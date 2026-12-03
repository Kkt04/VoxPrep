import json
import logging
import time
import httpx
from pydantic import BaseModel, Field, ValidationError
from app.core.config import get_settings

log = logging.getLogger("voxprep.groq")


class LLMUnavailable(Exception):
    """Raised with a user-friendly message (missing config, timeouts, repeated failures)."""


class QuestionItem(BaseModel):
    question: str
    topic: str
    difficulty: str
    grounded_in: str  # which resume/JD item this question is based on


class QuestionSet(BaseModel):
    questions: list[QuestionItem]


class JDAnalysisOut(BaseModel):
    extracted_skills: list[str]
    key_requirements: list[str]
    matched_skills: list[str]
    missing_skills: list[str]
    match_score: float = Field(ge=0, le=100)
    analysis_summary: str


class AnswerEvaluationOut(BaseModel):
    technical_score: float = Field(ge=0, le=100)
    communication_score: float = Field(ge=0, le=100)
    overall_score: float = Field(ge=0, le=100)
    feedback: str
    missing_concepts: list[str] = []
    followup_question: str | None = None


class InterviewReportOut(BaseModel):
    report_summary: str
    strengths: list[str]
    improvements: list[str]
    recommended_topics: list[str]


class GroqService:
    def __init__(self, transport: httpx.BaseTransport | None = None, max_retries: int = 3, timeout: float = 30.0):
        self.transport, self.max_retries, self.timeout = transport, max_retries, timeout

    @staticmethod
    def is_configured() -> bool:
        try:
            s = get_settings()
            return bool(s.groq_api_key and s.groq_model)
        except RuntimeError:
            return False

    def _check(self):
        s = get_settings()
        if not s.groq_api_key or not s.groq_model:
            raise LLMUnavailable("Groq is not configured: set GROQ_API_KEY and GROQ_MODEL in the backend environment.")
        return s

    def chat_json(self, system: str, user: str, schema: type[BaseModel]):
        s = self._check()
        payload = {
            "model": s.groq_model,
            "temperature": 0.3,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system + " Respond with JSON only."},
                {"role": "user", "content": user},
            ],
        }
        headers = {"Authorization": f"Bearer {s.groq_api_key}"}
        last = ""
        with httpx.Client(transport=self.transport, timeout=self.timeout) as client:
            for attempt in range(1, self.max_retries + 1):
                try:
                    r = client.post(f"{s.groq_base_url}/chat/completions", json=payload, headers=headers)
                    if r.status_code == 429 or r.status_code >= 500:
                        last = f"HTTP {r.status_code}"
                        time.sleep(min(2 ** attempt * 0.1, 2))
                        continue
                    if r.status_code >= 400:
                        raise LLMUnavailable(f"Groq rejected the request (HTTP {r.status_code}). Check GROQ_MODEL / key.")
                    body = r.json()
                    log.info("groq usage=%s", body.get("usage"))
                    return schema.model_validate(json.loads(body["choices"][0]["message"]["content"]))
                except (httpx.TimeoutException, httpx.TransportError) as e:
                    last = type(e).__name__
                    time.sleep(0.1)
                except (ValidationError, json.JSONDecodeError, KeyError) as e:
                    last = f"invalid structured output: {type(e).__name__}"
                    log.warning("groq bad output attempt %d: %s", attempt, last)
        raise LLMUnavailable(f"The AI service is temporarily unavailable ({last}). Please try again.")

    def generate_questions(self, resume_summary: str, jd_summary: str, n: int, difficulty: str) -> QuestionSet:
        system = (
            "You are a technical interviewer. Every question must be grounded in a specific item from the "
            "resume or job description and name it in 'grounded_in'. Do not invent resume content. "
            'Schema: {"questions":[{"question":str,"topic":str,"difficulty":str,"grounded_in":str}]}'
        )
        user = f"RESUME:\n{resume_summary}\n\nJOB DESCRIPTION:\n{jd_summary}\n\nGenerate {n} questions, difficulty={difficulty}."
        return self.chat_json(system, user, QuestionSet)

    def analyze_job_description(self, jd_text: str, resume_summary: str) -> JDAnalysisOut:
        system = (
            "You are a senior hiring advisor. Extract skills and requirements strictly from the provided job description "
            "and compare against the candidate resume. Do not invent skills. "
            'Schema: {"extracted_skills":[str],"key_requirements":[str],"matched_skills":[str],"missing_skills":[str],"match_score":float,"analysis_summary":str}'
        )
        user = f"CANDIDATE RESUME:\n{resume_summary or 'None provided'}\n\nJOB DESCRIPTION:\n{jd_text}"
        return self.chat_json(system, user, JDAnalysisOut)

    def evaluate_answer(
        self,
        question: str,
        topic: str,
        answer_text: str,
        resume_summary: str,
        jd_summary: str,
        speech_summary: str,
    ) -> AnswerEvaluationOut:
        system = (
            "You are a strict technical & communication interviewer. Score the candidate answer objectively (0-100). "
            "Identify concrete missing concepts and optionally propose one concise adaptive follow-up question if gaps remain. "
            'Schema: {"technical_score":float,"communication_score":float,"overall_score":float,"feedback":str,"missing_concepts":[str],"followup_question":str|null}'
        )
        user = (
            f"TOPIC: {topic}\nQUESTION: {question}\nANSWER:\n{answer_text}\n\n"
            f"SPEECH METRICS: {speech_summary}\nRESUME CONTEXT: {resume_summary or 'N/A'}\nJD CONTEXT: {jd_summary or 'N/A'}"
        )
        return self.chat_json(system, user, AnswerEvaluationOut)

    def synthesize_interview_report(self, title: str, target_role: str, turns_summary: str) -> InterviewReportOut:
        system = (
            "You are an interview evaluation panel lead. Summarize actual turn scores and feedback into an executive report. "
            "Do not fabricate skills or results not present in the turns. "
            'Schema: {"report_summary":str,"strengths":[str],"improvements":[str],"recommended_topics":[str]}'
        )
        user = f"SESSION: {title} ({target_role})\n\nTURNS:\n{turns_summary}"
        return self.chat_json(system, user, InterviewReportOut)
