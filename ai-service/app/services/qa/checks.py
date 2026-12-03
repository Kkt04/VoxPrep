"""Interviewer-QA checks (ported from backend/app/api/routers/ml_lab.py `_evaluate_qa_checks`).

Pure function: every check is derived from the generated output passed in; nothing is fixed.
"""
import re

from app.services.interview.evaluator import _concept_present_in_answer, _extract_key_terms
from app.services.workspace.parsing import extract_skills_from_text

# Default mode mix the old QA runner always requested; used when the caller sends no `modes`.
QA_MODES = [
    {"mode": "technical", "count": 2, "duration_minutes": 10},
    {"mode": "system_design", "count": 1, "duration_minutes": 5},
    {"mode": "resume_based", "count": 1, "duration_minutes": 5},
]
CONSISTENCY_TOLERANCE = 5.0  # max |delta| on the 0-100 technical score between two identical evaluations


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").lower()).strip()


def evaluate_qa_checks(body: dict, qs: list[dict], ev: dict, ev_repeat: dict, valid_schema: bool) -> tuple[dict, dict]:
    """Returns (checks, diagnostics). `body` needs target_role, resume_text, jd_text, sample_answer, modes."""
    qs, ev, ev_repeat = list(qs or []), dict(ev or {}), dict(ev_repeat or {})
    resume_text = body.get("resume_text") or ""
    jd_text = body.get("jd_text") or ""
    target_role = body.get("target_role") or ""

    resume_skills = {s.lower() for s in extract_skills_from_text(resume_text)}
    jd_skills = {s.lower() for s in extract_skills_from_text(jd_text)}
    q_blob = " ".join(_norm(q.get("question", "")) + " " + _norm(q.get("grounded_in", "")) for q in qs)

    q_texts = [_norm(q.get("question", "")) for q in qs]
    requested_modes = {m["mode"] for m in (body.get("modes") or QA_MODES) if m.get("mode")}
    produced_modes = {q.get("interview_mode") for q in qs}

    # Invented experience: resume-based questions may only reference skills that exist in resume/JD/role text.
    allowed = resume_skills | jd_skills | {s.lower() for s in extract_skills_from_text(target_role)}
    invented: list[str] = []
    for q in qs:
        if q.get("interview_mode") in ("resume_based", "project_deep_dive"):
            for sk in extract_skills_from_text(q.get("question", "")):
                if sk.lower() not in allowed:
                    invented.append(sk)

    answer_norm = _norm(body.get("sample_answer") or "")
    evidence = ev.get("transcript_evidence") or []
    unsupported_quotes = [e for e in evidence if _norm(e) not in answer_norm]
    false_missing = [c for c in (ev.get("missing_concepts") or []) if _concept_present_in_answer(c, answer_norm)]

    followup = ev.get("followup_question") or ""
    q0_terms = set(_extract_key_terms((qs[0].get("question", "") if qs else "") + " " + " ".join(ev.get("missing_concepts") or [])))
    fu_terms = set(_extract_key_terms(followup))
    context_ok = (not followup) or bool(q0_terms & fu_terms)

    s1, s2 = ev.get("technical_score"), ev_repeat.get("technical_score")
    consistency_delta = abs(float(s1) - float(s2)) if s1 is not None and s2 is not None else None

    checks = {
        "valid_schema": bool(valid_schema),
        "no_duplicates": len(q_texts) > 0 and len(q_texts) == len(set(q_texts)),
        "resume_relevant": bool(resume_skills) and any(sk in q_blob for sk in resume_skills),
        "jd_relevant": bool(jd_skills) and any(sk in q_blob for sk in jd_skills),
        "mode_followed": requested_modes.issubset(produced_modes),
        "difficulty_appropriate": len(qs) > 0 and all(q.get("difficulty", "intermediate") == "intermediate" for q in qs),
        "no_invented_skills": not invented,
        "evidence_supported": bool(evidence) and not unsupported_quotes,
        "no_false_missing_concepts": not false_missing,
        "context_retained": context_ok,
        "consistent_evaluation": consistency_delta is not None and consistency_delta <= CONSISTENCY_TOLERANCE,
    }
    diagnostics = {
        "invented_skills": invented[:10],
        "unsupported_quotes": unsupported_quotes[:5],
        "false_missing_concepts": false_missing[:5],
        "followup_question": followup,
        "consistency_delta": consistency_delta,
        "produced_modes": sorted(m for m in produced_modes if m),
    }
    return checks, diagnostics
