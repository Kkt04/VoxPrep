import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.logging_config import log_event
from app.services.interview.evaluator import evaluate_turn_answer, generate_session_questions, synthesize_report
from app.services.llm.groq_service import GroqService, LLMNotConfigured, LLMUnavailable
from app.services.workspace.parsing import analyze_jd_heuristic

router = APIRouter(prefix="/v1/llm", tags=["llm"])


class PromptRef(BaseModel):
    version: str = "v2.0"
    system_prompt: str | None = None


class ModeSpec(BaseModel):
    mode: str = "technical"
    count: int = Field(default=1, ge=1, le=50)
    duration_minutes: int = 5


class ClaimRef(BaseModel):
    claim_type: str = "experience"
    title: str = ""
    claim_text: str = ""
    technologies: list[str] = []


class BankItem(BaseModel):
    topic: str = "General"
    difficulty: str = "intermediate"
    category: str = "technical"
    question_text: str
    expected_points: list[str] = []
    tags: list[str] = []


class JdIn(BaseModel):
    jd_text: str
    resume_skills: list[str] = []
    resume_summary: str = ""


class SimpleQuestionsIn(BaseModel):
    resume_summary: str = Field(min_length=20)
    jd_summary: str = Field(min_length=20)
    n: int = Field(default=5, ge=1, le=20)
    difficulty: str = "intermediate"


class SessionQuestionsIn(BaseModel):
    target_role: str = ""
    difficulty: str = "intermediate"
    n: int = Field(default=5, ge=1, le=50)
    resume_text: str = ""
    jd_text: str = ""
    focus_topics: list[str] = []
    modes: list[ModeSpec] = []
    persona: str = "structured_panel"
    language: str = "English"
    claims: list[ClaimRef] = []
    question_bank: list[BankItem] = []
    prompt: PromptRef = PromptRef()


class EvaluateIn(BaseModel):
    question: str
    topic: str = "General"
    answer_text: str = ""
    speech_metrics: dict = {}
    interview_mode: str = "technical"
    expected_concepts: list[str] = []
    resume_summary: str = ""
    jd_summary: str = ""
    # Optional admin-written model answer (question bank). Used as grading context: the candidate is judged on
    # conceptual equivalence, never on matching its wording.
    reference_answer: str = ""
    allow_followup: bool = True
    prompt: PromptRef = PromptRef()


class ReportIn(BaseModel):
    title: str = ""
    target_role: str = ""
    turns: list[dict] = []
    prompt: PromptRef = PromptRef()


@router.post("/jd-analyze")
def jd_analyze(body: JdIn):
    if GroqService.is_configured():
        try:
            res = GroqService().analyze_job_description(body.jd_text[:6000], body.resume_summary[:3000])
            log_event(logging.INFO, "llm_jd_analyze", "JD analyzed via Groq")
            return res.model_dump() | {"analysis_mode": "groq"}
        except LLMUnavailable as exc:
            log_event(logging.WARNING, "llm_groq_fallback", "Groq unavailable for JD analysis; using heuristic", error=type(exc).__name__)
    return analyze_jd_heuristic(body.jd_text, body.resume_skills)


@router.post("/questions/simple")
def simple_questions(body: SimpleQuestionsIn):
    try:
        return GroqService().generate_questions(body.resume_summary, body.jd_summary, body.n, body.difficulty).model_dump()
    except LLMNotConfigured as e:
        raise HTTPException(503, str(e))
    except LLMUnavailable as e:
        raise HTTPException(502, str(e))


@router.post("/questions/session")
def session_questions(body: SessionQuestionsIn):
    qs, mode, version = generate_session_questions(
        target_role=body.target_role,
        difficulty=body.difficulty,
        n=body.n,
        resume_text=body.resume_text,
        jd_text=body.jd_text,
        focus_topics=body.focus_topics,
        modes=[m.model_dump() for m in body.modes] or None,
        persona=body.persona,
        language=body.language,
        claims=[c.model_dump() for c in body.claims],
        question_bank=[q.model_dump() for q in body.question_bank],
        prompt=body.prompt.model_dump(),
    )
    return {"questions": qs, "mode": mode, "prompt_version": version}


@router.post("/evaluate")
def evaluate(body: EvaluateIn):
    out = evaluate_turn_answer(
        question=body.question,
        topic=body.topic,
        answer_text=body.answer_text,
        speech_metrics=body.speech_metrics,
        interview_mode=body.interview_mode,
        expected_concepts_seed=body.expected_concepts,
        resume_summary=body.resume_summary,
        jd_summary=body.jd_summary,
        allow_followup=body.allow_followup,
        prompt=body.prompt.model_dump(),
        reference_answer=body.reference_answer,
    )
    log_event(logging.INFO, "llm_evaluate", "Answer evaluated", evaluation_mode=out.get("evaluation_mode"), interview_mode=body.interview_mode)
    return out


@router.post("/report")
def report(body: ReportIn):
    return synthesize_report(body.title, body.target_role, body.turns, prompt=body.prompt.model_dump())
