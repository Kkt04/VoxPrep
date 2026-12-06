import json
import logging
import time
import httpx
from pydantic import BaseModel, Field, ValidationError
from app.config import get_settings

log = logging.getLogger("voxprep.groq")


class LLMUnavailable(Exception):
    """Raised with a user-friendly message (missing config, timeouts, repeated failures)."""


class LLMNotConfigured(LLMUnavailable):
    """GROQ_API_KEY / GROQ_MODEL missing (maps to HTTP 503)."""


class QuestionItem(BaseModel):
    question: str
    topic: str
    difficulty: str
    grounded_in: str  # which resume/JD item this question is based on
    interview_mode: str = "technical"
    expected_concepts: list[str] = []


class QuestionSet(BaseModel):
    questions: list[QuestionItem]


class JDAnalysisOut(BaseModel):
    extracted_skills: list[str]
    key_requirements: list[str]
    matched_skills: list[str]
    missing_skills: list[str]
    match_score: float = Field(ge=0, le=100)
    analysis_summary: str


class RubricScoresOut(BaseModel):
    technical_correctness: float = Field(ge=0, le=10)
    relevance: float = Field(ge=0, le=10)
    completeness: float = Field(ge=0, le=10)
    conceptual_understanding: float = Field(ge=0, le=10)
    logical_reasoning: float = Field(ge=0, le=10)
    problem_solving: float = Field(ge=0, le=10)
    explanation_quality: float = Field(ge=0, le=10)
    communication_clarity: float = Field(ge=0, le=10)


class AnswerEvaluationOut(BaseModel):
    technical_score: float = Field(ge=0, le=100)
    communication_score: float = Field(ge=0, le=100)
    overall_score: float = Field(ge=0, le=100)
    rubric_scores: RubricScoresOut
    correct_concepts: list[str] = []
    missing_concepts: list[str] = []
    incorrect_statements: list[str] = []
    explanation_gap: str = ""
    transcript_evidence: list[str] = []
    suggested_answer: str = ""
    feedback: str
    followup_question: str | None = None


class InterviewReportOut(BaseModel):
    report_summary: str
    strengths: list[str]
    improvements: list[str]
    recommended_topics: list[str]


class GroqService:
    # Test hook: tests set this to an httpx.MockTransport so service-level code paths (evaluator, routers)
    # talk to a MOCKED Groq. None in production -> real network transport.
    default_transport: httpx.BaseTransport | None = None

    def __init__(self, transport: httpx.BaseTransport | None = None, max_retries: int = 3, timeout: float = 30.0):
        self.transport = transport if transport is not None else GroqService.default_transport
        self.max_retries, self.timeout = max_retries, timeout

    @staticmethod
    def is_configured() -> bool:
        s = get_settings()
        return bool(s.groq_api_key and s.groq_model)

    @staticmethod
    def active_model_id() -> str:
        return get_settings().groq_model or "unconfigured"

    def _check(self):
        s = get_settings()
        if not s.groq_api_key or not s.groq_model:
            raise LLMNotConfigured("Groq is not configured: set GROQ_API_KEY and GROQ_MODEL in the AI service environment.")
        return s

    def chat_json(self, system: str, user: str, schema: type[BaseModel]):
        s = self._check()
        payload = {
            "model": s.groq_model,
            "temperature": 0.25,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system + " Respond with valid JSON only."},
                {"role": "user", "content": user},
            ],
        }
        headers = {"Authorization": f"Bearer {s.groq_api_key}"}
        last = ""
        with httpx.Client(transport=self.transport, timeout=self.timeout) as client:
            for attempt in range(1, self.max_retries + 1):
                try:
                    r = client.post(f"{s.groq_base_url.rstrip('/')}/chat/completions", json=payload, headers=headers)
                    if r.status_code == 429 or r.status_code >= 500:
                        last = f"HTTP {r.status_code}"
                        # Free tiers rate-limit per minute: honour retry-after (bounded by EVAL_MAX_WAIT_S).
                        try:
                            hint = float(r.headers.get("retry-after", "0"))
                        except ValueError:
                            hint = 0.0
                        time.sleep(min(max(hint, 2 ** attempt * 0.1), get_settings().eval_max_wait_s))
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

    def generate_questions_multi_mode(
        self,
        resume_summary: str,
        jd_summary: str,
        modes_spec: str,
        difficulty: str,
        persona: str,
        language: str,
        system_override: str | None = None,
    ) -> QuestionSet:
        # A stored prompt version replaces the persona text only; the output schema is always appended so a
        # custom prompt can't break structured parsing.
        schema = 'Schema: {"questions":[{"question":str,"topic":str,"difficulty":str,"grounded_in":str,"interview_mode":str,"expected_concepts":[str]}]}'
        system = (system_override.strip() + " " if system_override else (
            "You are an expert technical interview panelist. Generate non-duplicate questions strictly matching "
            "each requested interview_mode and grounded in provided resume claims or JD requirements. Never invent "
            "resume experience. Include expected_concepts for evidence-based grading. "
            )) + schema
        user = (
            f"PERSONA: {persona} | LANGUAGE: {language} | DIFFICULTY: {difficulty}\n"
            f"MODE BREAKDOWN: {modes_spec}\n"
            f"RESUME & CLAIMS:\n{resume_summary}\n\nJOB DESCRIPTION:\n{jd_summary}"
        )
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
        interview_mode: str,
        expected_concepts: list[str],
        answer_text: str,
        resume_summary: str,
        jd_summary: str,
        speech_summary: str,
        system_override: str | None = None,
        reference_answer: str = "",
    ) -> AnswerEvaluationOut:
        # Legacy evaluator (the judge in app/services/evaluation/judge.py is the live path). The schema is always
        # appended to a stored prompt so a custom prompt can't break structured parsing.
        schema = (
            'Schema: {"technical_score":float,"communication_score":float,"overall_score":float,'
            '"rubric_scores":{"technical_correctness":float,"relevance":float,"completeness":float,'
            '"conceptual_understanding":float,"logical_reasoning":float,"problem_solving":float,'
            '"explanation_quality":float,"communication_clarity":float},'
            '"correct_concepts":[str],"missing_concepts":[str],"incorrect_statements":[str],'
            '"explanation_gap":str,"transcript_evidence":[str],"suggested_answer":str,'
            '"feedback":str,"followup_question":str|null}'
        )
        system = (system_override.strip() + " " if system_override else (
            "You are an evidence-based interview evaluator. Grade strictly from the candidate's actual answer. "
            "Quote verbatim phrases in transcript_evidence. Never mark a concept missing if it appears in the answer. "
            "Keep technical_score (content) independent from communication_score (delivery). "
        )) + schema
        user = (
            f"MODE: {interview_mode} | TOPIC: {topic}\n"
            f"QUESTION: {question}\n"
            f"EXPECTED CONCEPTS: {expected_concepts}\n"
            + (
                f"REFERENCE ANSWER (grading guide only; credit equivalent ideas in any wording, do not require "
                f"matching phrases):\n{reference_answer}\n"
                if reference_answer
                else ""
            )
            + f"CANDIDATE ANSWER:\n{answer_text}\n\n"
            f"SPEECH DELIVERY METRICS (for communication context only): {speech_summary}\n"
            f"RESUME CONTEXT: {resume_summary or 'N/A'}\nJD CONTEXT: {jd_summary or 'N/A'}"
        )
        return self.chat_json(system, user, AnswerEvaluationOut)

    def synthesize_interview_report(
        self,
        title: str,
        target_role: str,
        turns_summary: str,
        system_override: str | None = None,
    ) -> InterviewReportOut:
        schema = 'Schema: {"report_summary":str,"strengths":[str],"improvements":[str],"recommended_topics":[str]}'
        system = (system_override.strip() + " " if system_override else (
            "You are an interview evaluation panel lead. Summarize actual turn scores and evidence into an executive report. "
            "Do not fabricate skills or results not present in the turns. "
        )) + schema
        user = f"SESSION: {title} ({target_role})\n\nTURNS:\n{turns_summary}"
        return self.chat_json(system, user, InterviewReportOut)
