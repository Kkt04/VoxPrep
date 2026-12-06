import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.logging_config import log_event
from app.services.interview.evaluator import evaluate_turn_answer, generate_session_questions, synthesize_report
from app.services.llm.groq_service import GroqService, LLMNotConfigured, LLMUnavailable
from app.config import get_settings
from app.services.evaluation.judge import judge_answer
from app.services.llm.providers import LLMChainFailed
from app.services.workspace.documents import extract_jd, match_skills

router = APIRouter(prefix="/v1/llm", tags=["llm"])


class PromptRef(BaseModel):
    version: str = "v2.0"
    system_prompt: str | None = None


def _prompt_ref(p: "PromptRef") -> tuple[str, str | None]:
    sp = p.system_prompt if isinstance(p.system_prompt, str) and p.system_prompt.strip() else None
    return p.version, sp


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
    # Judge context (all optional). Resume context should be a short, relevant summary, never the raw resume.
    difficulty: str = "intermediate"
    category: str = ""
    jd_requirements: str = ""
    parent_question: str = ""
    parent_answer: str = ""


class ReportIn(BaseModel):
    title: str = ""
    target_role: str = ""
    turns: list[dict] = []
    prompt: PromptRef = PromptRef()


@router.post("/jd-analyze")
def jd_analyze(body: JdIn):
    """Structured JD extraction (LLM when configured, else heuristic) + deterministic skill match.

    Only the job description goes to the LLM; the candidate's skills are matched here, so no resume content is
    sent to the provider (`resume_summary` is accepted for backwards compatibility and ignored).
    """
    details = extract_jd(body.jd_text)
    m = match_skills(details, body.resume_skills)
    llm = details["extraction_mode"].startswith("llm:")
    log_event(logging.INFO, "llm_jd_analyze", "JD analyzed", mode=details["extraction_mode"])
    skills = list(dict.fromkeys([*details["required_skills"], *details["tools"], *details["preferred_skills"]]))
    n_req = len(details["required_skills"]) + len(details["tools"])
    summary_bits = [
        f"{details['title'] or 'Role'}{(' at ' + details['company']) if details['company'] else ''}",
        f"{n_req} required skill(s)/tool(s), {len(details['preferred_skills'])} preferred",
    ]
    if details["experience_required"]:
        summary_bits.append(f"experience: {details['experience_required']}")
    if m["match_score"] is not None:
        summary_bits.append(f"you match {len(m['matched_skills'])} of them")
    if m["missing_skills"]:
        summary_bits.append("gaps: " + ", ".join(m["missing_skills"][:5]))
    return {
        "extracted_skills": skills,
        "key_requirements": (details["qualifications"] + details["responsibilities"])[:12],
        **m,
        "analysis_summary": "; ".join(summary_bits) + ".",
        "analysis_mode": "llm" if llm else "heuristic_fallback",
        "details": details,
    }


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
    """LLM-as-a-judge evaluation of one answer. 422 for an empty answer (nothing to grade); 503 with
    code=evaluation_unavailable when no provider returns a valid judgement. Never returns a default score."""
    if not body.answer_text.strip():
        raise HTTPException(422, {"code": "empty_answer", "message": "The answer is empty, so there is nothing to evaluate."})
    _, sys_prompt = _prompt_ref(body.prompt)
    try:
        out = judge_answer(
            question=body.question,
            topic=body.topic,
            interview_mode=body.interview_mode,
            category=body.category,
            difficulty=body.difficulty,
            answer_text=body.answer_text,
            expected_concepts=body.expected_concepts,
            reference_answer=body.reference_answer,
            jd_requirements=body.jd_requirements or body.jd_summary,
            resume_context=body.resume_summary,
            parent_question=body.parent_question,
            parent_answer=body.parent_answer,
            allow_followup=body.allow_followup,
            system_override=sys_prompt,
        )
        out["prompt_version"] = body.prompt.version
        log_event(logging.INFO, "llm_evaluate", "Answer evaluated", evaluation_mode="llm_judge",
                  model=out.get("model_identifier"), interview_mode=body.interview_mode, is_followup=bool(body.parent_question))
        return out
    except LLMChainFailed as exc:
        log_event(logging.WARNING, "llm_evaluate_failed", "No evaluation provider produced a valid judgement",
                  attempts=len(exc.attempts), error=str(exc)[:300])
        if not get_settings().eval_allow_heuristic:
            raise HTTPException(503, {"code": "evaluation_unavailable",
                                      "message": "The answer could not be evaluated right now. It has been saved; retry the evaluation shortly."})
    # Explicit offline/dev mode only (EVAL_ALLOW_HEURISTIC=1): keyword heuristic, clearly labelled.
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
