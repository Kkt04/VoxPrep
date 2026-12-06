"""LLM-as-a-judge answer evaluation.

Each answer is judged on its own, against its own question. The LLM scores rubric criteria (0-10, each with a
reason) and lists evidence; the numeric scores are then computed HERE from fixed weights, so the same criterion
scores always give the same total and a provider can't skew the weighting.

Rubrics (weights sum to 1.0)
  technical  : technical_correctness .35, relevance .20, completeness .20, clarity .15, practical_understanding .10
  behavioral : relevance .20, structure .25, example_quality .25, clarity .20, impact_reflection .10
    (used for hr / behavioral questions: communication, structure (STAR) and the quality of the example matter,
    not technical correctness)

Scores
  overall_score       = 10 * sum(weight_k * criterion_k)                      (0-100)
  communication_score = 10 * clarity
  technical_score     = content criteria (all except clarity), re-weighted to sum to 1, *10
  Verdict caps keep labels and numbers consistent: no_answer/irrelevant <= 20, incorrect <= 35,
  partially_correct <= 60.

A follow-up is judged against the follow-up question; the parent question and the previous answer are given
only as context.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.services.llm.providers import ProviderSpec, chat_json_chain

RUBRICS: dict[str, dict[str, float]] = {
    "technical": {
        "technical_correctness": 0.35,
        "relevance": 0.20,
        "completeness": 0.20,
        "clarity": 0.15,
        "practical_understanding": 0.10,
    },
    "behavioral": {
        "relevance": 0.20,
        "structure": 0.25,
        "example_quality": 0.25,
        "clarity": 0.20,
        "impact_reflection": 0.10,
    },
}
CRITERION_HELP = {
    "technical_correctness": "Are the statements technically accurate? Penalise errors and misconceptions.",
    "relevance": "Does the answer address THIS question rather than a different one?",
    "completeness": "Breadth and depth: are the key concepts covered, with reasoning, not just named?",
    "clarity": "Is the explanation well organised and easy to follow?",
    "practical_understanding": "Concrete examples, trade-offs, real-world use or experience.",
    "structure": "Clear situation, task, action and result (STAR) or an equally clear structure.",
    "example_quality": "Is there a specific, believable example with the candidate's own role and actions?",
    "impact_reflection": "Outcome or measurable impact, and what the candidate learned.",
}
BEHAVIORAL_MODES = {"hr", "behavioral"}
VERDICTS = ("no_answer", "irrelevant", "incorrect", "partially_correct", "correct_incomplete", "accurate", "excellent")
VERDICT_CAPS = {"no_answer": 20.0, "irrelevant": 20.0, "incorrect": 35.0, "partially_correct": 60.0}
JUDGE_VERSION = "judge-v1"


class Criterion(BaseModel):
    score: float = Field(ge=0, le=10)
    reason: str = Field(min_length=1, max_length=600)


class JudgeOut(BaseModel):
    criteria: dict[str, Criterion]
    verdict: Literal["no_answer", "irrelevant", "incorrect", "partially_correct", "correct_incomplete", "accurate", "excellent"]
    correct_points: list[str] = []
    missing_points: list[str] = []
    inaccuracies: list[str] = []
    strengths: list[str] = []
    improvements: list[str] = []
    ideal_answer: str = Field(min_length=1)
    meets_expected_concepts: bool
    confidence: float = Field(ge=0, le=1)
    feedback: str = Field(min_length=1)
    evidence_quotes: list[str] = []
    followup_question: str | None = None


def strict_schema(profile: str) -> dict:
    """JSON Schema for providers with constrained decoding (all properties required, no extras)."""
    strs = {"type": "array", "items": {"type": "string"}}
    crit = {
        "type": "object",
        "properties": {"score": {"type": "number"}, "reason": {"type": "string"}},
        "required": ["score", "reason"],
        "additionalProperties": False,
    }
    props = {
        "criteria": {
            "type": "object",
            "properties": {k: crit for k in RUBRICS[profile]},
            "required": list(RUBRICS[profile]),
            "additionalProperties": False,
        },
        "verdict": {"type": "string", "enum": list(VERDICTS)},
        "correct_points": strs,
        "missing_points": strs,
        "inaccuracies": strs,
        "strengths": strs,
        "improvements": strs,
        "ideal_answer": {"type": "string"},
        "meets_expected_concepts": {"type": "boolean"},
        "confidence": {"type": "number"},
        "feedback": {"type": "string"},
        "evidence_quotes": strs,
        "followup_question": {"anyOf": [{"type": "string"}, {"type": "null"}]},
    }
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


def rubric_profile(interview_mode: str, category: str = "") -> str:
    return "behavioral" if (interview_mode in BEHAVIORAL_MODES or category in BEHAVIORAL_MODES) else "technical"


def compute_scores(criteria: dict[str, float], profile: str, verdict: str) -> dict[str, float]:
    weights = RUBRICS[profile]
    overall = 10.0 * sum(w * float(criteria[k]) for k, w in weights.items())
    content = {k: w for k, w in weights.items() if k != "clarity"}
    content_total = sum(content.values())
    technical = 10.0 * sum(w * float(criteria[k]) for k, w in content.items()) / content_total
    cap = VERDICT_CAPS.get(verdict)
    if cap is not None:
        overall, technical = min(overall, cap), min(technical, cap)
    return {
        "overall_score": round(overall, 1),
        "technical_score": round(technical, 1),
        "communication_score": round(10.0 * float(criteria["clarity"]), 1),
    }


def _schema_block(profile: str) -> str:
    keys = RUBRICS[profile]
    crit_lines = "\n".join(f'  - "{k}" (weight {int(w * 100)}%): {CRITERION_HELP[k]}' for k, w in keys.items())
    crit_json = ", ".join(f'"{k}": {{"score": 0-10, "reason": str}}' for k in keys)
    return (
        f"RUBRIC ({profile}). Score each criterion 0-10 (decimals allowed) with a one-sentence reason:\n{crit_lines}\n\n"
        "Score anchors: 0-2 wrong, empty or off-topic; 3-4 major gaps or errors; 5-6 partly correct; "
        "7-8 correct with minor gaps; 9-10 complete, precise and insightful.\n"
        f"verdict must be one of {list(VERDICTS)} and match the scores.\n\n"
        "Return ONLY a JSON object with exactly these fields:\n"
        "{"
        f'"criteria": {{{crit_json}}}, '
        '"verdict": str, "correct_points": [str], "missing_points": [str], "inaccuracies": [str], '
        '"strengths": [str], "improvements": [str], "ideal_answer": str, "meets_expected_concepts": bool, '
        '"confidence": 0-1, "feedback": str, "evidence_quotes": [str], "followup_question": str|null'
        "}"
    )


DEFAULT_SYSTEM = (
    "You are a rigorous, fair technical interviewer acting as an answer evaluator. Judge ONLY the candidate's answer "
    "to the given question. Credit correct ideas in any wording: never require the reference wording. Do not reward "
    "length, confidence or keyword-dropping without understanding. Penalise factual errors. If the answer is empty, "
    "off-topic or a non-answer, score it low and say so. Claims on a resume are not evidence: only what the candidate "
    "says in this answer counts. evidence_quotes must be verbatim substrings of the candidate answer."
)


def build_prompt(
    *,
    question: str,
    topic: str,
    interview_mode: str,
    difficulty: str,
    answer_text: str,
    expected_concepts: list[str],
    reference_answer: str,
    jd_requirements: str,
    resume_context: str,
    parent_question: str,
    parent_answer: str,
    allow_followup: bool,
    profile: str,
    system_override: str | None,
) -> tuple[str, str]:
    system = (system_override.strip() + "\n\n" if system_override else DEFAULT_SYSTEM + "\n\n") + _schema_block(profile)
    parts = [
        f"INTERVIEW MODE: {interview_mode} | TOPIC: {topic or 'General'} | DIFFICULTY: {difficulty or 'intermediate'}",
    ]
    if parent_question:
        parts.append(
            "THIS IS A FOLLOW-UP QUESTION. Context only (do NOT grade it):\n"
            f"  Parent question: {parent_question}\n  Candidate's previous answer: {parent_answer or '(none)'}\n"
            "Grade the answer below strictly against the FOLLOW-UP question."
        )
    parts.append(f"QUESTION: {question}")
    parts.append(f"EXPECTED CONCEPTS (guide, not a checklist of phrases): {expected_concepts or 'not provided'}")
    if reference_answer:
        parts.append(
            "REFERENCE ANSWER (grading guide only; credit equivalent ideas in any wording, do not require matching phrases):\n"
            + reference_answer
        )
    if jd_requirements:
        parts.append(f"JOB REQUIREMENTS (context for relevance): {jd_requirements}")
    if resume_context:
        parts.append(f"CANDIDATE BACKGROUND (context only; not evidence of skill): {resume_context}")
    parts.append(f'CANDIDATE ANSWER:\n"""\n{answer_text}\n"""')
    parts.append(
        "followup_question: one probing question about the most important gap, or null."
        if allow_followup
        else "followup_question must be null."
    )
    return system, "\n\n".join(parts)


def judge_answer(
    *,
    question: str,
    topic: str = "General",
    interview_mode: str = "technical",
    category: str = "",
    difficulty: str = "intermediate",
    answer_text: str,
    expected_concepts: list[str] | None = None,
    reference_answer: str = "",
    jd_requirements: str = "",
    resume_context: str = "",
    parent_question: str = "",
    parent_answer: str = "",
    allow_followup: bool = True,
    system_override: str | None = None,
    providers: list[ProviderSpec] | None = None,
) -> dict:
    """Evaluate one answer. Raises LLMChainFailed if no provider returns a valid judgement."""
    profile = rubric_profile(interview_mode, category)
    keys = set(RUBRICS[profile])
    system, user = build_prompt(
        question=question,
        topic=topic,
        interview_mode=interview_mode,
        difficulty=difficulty,
        answer_text=answer_text,
        expected_concepts=list(expected_concepts or []),
        reference_answer=(reference_answer or "")[:3000],
        jd_requirements=(jd_requirements or "")[:1500],
        resume_context=(resume_context or "")[:1200],
        parent_question=parent_question or "",
        parent_answer=(parent_answer or "")[:2000],
        allow_followup=allow_followup,
        profile=profile,
        system_override=system_override,
    )

    def check(out: JudgeOut) -> None:
        got = set(out.criteria)
        if got != keys:
            raise ValueError(f"criteria keys must be exactly {sorted(keys)}; got {sorted(got)}")

    out, spec = chat_json_chain(system, user, JudgeOut, validate=check, providers=providers, json_schema=strict_schema(profile))
    crit = {k: round(float(out.criteria[k].score), 1) for k in RUBRICS[profile]}
    scores = compute_scores(crit, profile, out.verdict)

    answer_norm = " ".join(answer_text.lower().split())
    evidence = [q for q in out.evidence_quotes if q.strip() and " ".join(q.lower().split()) in answer_norm][:4]
    return {
        **scores,
        "rubric_scores": crit,
        "correct_concepts": out.correct_points[:8],
        "missing_concepts": out.missing_points[:8],
        "incorrect_statements": out.inaccuracies[:8],
        "explanation_gap": " ".join(out.improvements[:3]),
        "transcript_evidence": evidence,
        "suggested_answer": out.ideal_answer,
        "feedback": out.feedback,
        "followup_question": (out.followup_question or None) if allow_followup else None,
        "evaluation_mode": "llm_judge",
        "model_identifier": spec.label[:80],
        "evaluation_details": {
            "judge_version": JUDGE_VERSION,
            "rubric_profile": profile,
            "weights": RUBRICS[profile],
            "criteria": {k: {"score": crit[k], "reason": out.criteria[k].reason} for k in RUBRICS[profile]},
            "verdict": out.verdict,
            "verdict_cap": VERDICT_CAPS.get(out.verdict),
            "strengths": out.strengths[:6],
            "improvements": out.improvements[:6],
            "meets_expected_concepts": out.meets_expected_concepts,
            "confidence": round(out.confidence, 2),
            "provider": spec.name,
            "model": spec.model,
            "is_followup": bool(parent_question),
        },
    }
