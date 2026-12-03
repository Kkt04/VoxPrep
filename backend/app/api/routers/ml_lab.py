import random
import re
import time
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import audit, require_roles
from app.core.db import get_db
from app.models.entities import (
    BlindEvaluation,
    Experiment,
    ExperimentResult,
    InterviewerQATest,
    PromptVersion,
    User,
)
from app.services.interview.evaluator import (
    _concept_present_in_answer,
    _extract_key_terms,
    evaluate_turn_answer,
    generate_session_questions,
)
from app.services.workspace.parsing import extract_skills_from_text

router = APIRouter(prefix="/api", tags=["ml_lab_qa"])


# ---------- Prompt Version Management ----------
class PromptCreateIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    version: str = Field(min_length=1, max_length=40)
    system_prompt: str = Field(min_length=20)
    model_identifier: str = "configured_groq_or_heuristic"
    config: dict = Field(default_factory=dict)
    is_active: bool = True


@router.get("/ml-lab/prompts")
def list_prompts(
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    rows = db.scalars(select(PromptVersion).order_by(PromptVersion.name.asc(), PromptVersion.id.desc())).all()
    return [
        {
            "id": p.id,
            "name": p.name,
            "version": p.version,
            "system_prompt": p.system_prompt,
            "model_identifier": p.model_identifier,
            "config": p.config,
            "is_active": p.is_active,
            "created_at": p.created_at.isoformat(),
        }
        for p in rows
    ]


@router.post("/ml-lab/prompts", status_code=201)
def create_prompt_version(
    body: PromptCreateIn,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("admin")),
):
    if body.name not in ("question_generation", "answer_evaluation", "report_synthesis"):
        raise HTTPException(422, "name must be question_generation, answer_evaluation, or report_synthesis")
    if body.is_active:
        for prev in db.scalars(select(PromptVersion).where(PromptVersion.name == body.name, PromptVersion.is_active.is_(True))).all():
            prev.is_active = False
    pv = PromptVersion(
        name=body.name,
        version=body.version.strip(),
        system_prompt=body.system_prompt.strip(),
        model_identifier=body.model_identifier.strip(),
        config=body.config,
        is_active=body.is_active,
        created_by=admin.id,
    )
    db.add(pv)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(409, "Prompt version already exists for this name")
    db.refresh(pv)
    audit(db, admin.id, "prompt_version_create", f"prompt:{pv.id}", f"{pv.name}@{pv.version}")
    return {"id": pv.id, "name": pv.name, "version": pv.version, "is_active": pv.is_active}


@router.patch("/ml-lab/prompts/{prompt_id}/activate")
def activate_prompt_version(
    prompt_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("admin")),
):
    pv = db.get(PromptVersion, prompt_id)
    if not pv:
        raise HTTPException(404, "Prompt version not found")
    for prev in db.scalars(select(PromptVersion).where(PromptVersion.name == pv.name)).all():
        prev.is_active = prev.id == pv.id
    db.commit()
    audit(db, admin.id, "prompt_version_activate", f"prompt:{pv.id}", f"{pv.name}@{pv.version}")
    return {"id": pv.id, "is_active": True}


# ---------- AI Interviewer Quality Testing ----------
class QATestRunIn(BaseModel):
    prompt_version_id: int | None = None
    target_role: str = "Backend & Speech ML Engineer"
    resume_text: str = "Built FastAPI services with PostgreSQL indexing and Whisper ASR pipelines."
    jd_text: str = "Seeking Backend Engineer experienced in FastAPI, PostgreSQL, Docker, and System Design."
    sample_answer: str = "A PostgreSQL B-tree index speeds up SELECT lookups, while adding storage overhead and slower INSERT and UPDATE writes."


@router.get("/ml-lab/qa-tests")
def list_interviewer_qa_tests(
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    rows = db.scalars(select(InterviewerQATest).order_by(InterviewerQATest.id.desc()).limit(50)).all()
    n = len(rows)
    if n == 0:
        reliability = {
            "total_runs": 0,
            "pass_rate": None,
            "duplicate_question_rate": None,
            "invalid_response_rate": None,
            "unsupported_feedback_rate": None,
            "context_retention_failure_rate": None,
            "invented_skill_rate": None,
            "false_missing_concept_rate": None,
            "evaluation_consistency_rate": None,
            "avg_latency_ms": None,
        }
    else:
        def rate_failed(key: str) -> float | None:
            applicable = [r for r in rows if key in (r.checks or {})]
            if not applicable:
                return None
            return round(sum(1 for r in applicable if not r.checks[key]) / len(applicable) * 100.0, 1)

        passed = sum(1 for r in rows if r.passed)
        consistency_fail = rate_failed("consistent_evaluation")
        reliability = {
            "total_runs": n,
            "pass_rate": round((passed / n) * 100.0, 1),
            "duplicate_question_rate": rate_failed("no_duplicates"),
            "invalid_response_rate": rate_failed("valid_schema"),
            "unsupported_feedback_rate": rate_failed("evidence_supported"),
            "context_retention_failure_rate": rate_failed("context_retained"),
            "invented_skill_rate": rate_failed("no_invented_skills"),
            "false_missing_concept_rate": rate_failed("no_false_missing_concepts"),
            "evaluation_consistency_rate": None if consistency_fail is None else round(100.0 - consistency_fail, 1),
            "avg_latency_ms": round(sum(r.latency_ms for r in rows) / n, 1),
        }
    return {
        "reliability": reliability,
        "runs": [
            {
                "id": r.id,
                "prompt_version_id": r.prompt_version_id,
                "test_name": r.test_name,
                "checks": r.checks,
                "passed": r.passed,
                "latency_ms": r.latency_ms,
                "failure_reason": r.failure_reason,
                "generated_output": r.generated_output,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ],
    }


QA_MODES = [
    {"mode": "technical", "count": 2, "duration_minutes": 10},
    {"mode": "system_design", "count": 1, "duration_minutes": 5},
    {"mode": "resume_based", "count": 1, "duration_minutes": 5},
]
CONSISTENCY_TOLERANCE = 5.0  # max |delta| on the 0-100 technical score between two identical evaluations


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").lower()).strip()


def _evaluate_qa_checks(body: "QATestRunIn", qs: list[dict], ev: dict, ev_repeat: dict, valid_schema: bool) -> tuple[dict, dict]:
    """Pure function: derive pass/fail checks from real generated output. Returns (checks, diagnostics)."""
    resume_skills = {s.lower() for s in extract_skills_from_text(body.resume_text)}
    jd_skills = {s.lower() for s in extract_skills_from_text(body.jd_text)}
    q_blob = " ".join(_norm(q.get("question", "")) + " " + _norm(q.get("grounded_in", "")) for q in qs)

    q_texts = [_norm(q.get("question", "")) for q in qs]
    requested_modes = {m["mode"] for m in QA_MODES}
    produced_modes = {q.get("interview_mode") for q in qs}

    # Invented experience: resume-based questions may only reference skills that exist in resume/JD/role text.
    allowed = resume_skills | jd_skills | {s.lower() for s in extract_skills_from_text(body.target_role)}
    invented: list[str] = []
    for q in qs:
        if q.get("interview_mode") in ("resume_based", "project_deep_dive"):
            for sk in extract_skills_from_text(q.get("question", "")):
                if sk.lower() not in allowed:
                    invented.append(sk)

    answer_norm = _norm(body.sample_answer)
    evidence = ev.get("transcript_evidence") or []
    unsupported_quotes = [e for e in evidence if _norm(e) not in answer_norm]
    false_missing = [c for c in (ev.get("missing_concepts") or []) if _concept_present_in_answer(c, answer_norm)]

    followup = ev.get("followup_question") or ""
    q0_terms = set(_extract_key_terms((qs[0]["question"] if qs else "") + " " + " ".join(ev.get("missing_concepts") or [])))
    fu_terms = set(_extract_key_terms(followup))
    context_ok = (not followup) or bool(q0_terms & fu_terms)

    s1, s2 = ev.get("technical_score"), ev_repeat.get("technical_score")
    consistency_delta = abs(float(s1) - float(s2)) if s1 is not None and s2 is not None else None

    checks = {
        "valid_schema": valid_schema,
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


@router.post("/ml-lab/qa-tests/run", status_code=201)
def run_interviewer_qa_test(
    body: QATestRunIn,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    """Execute live quality checks against the question-generation and answer-evaluation pipelines.

    Every check is computed from the actual generated output of this run (no fixed values)."""
    pv = None
    if body.prompt_version_id is not None:
        pv = db.get(PromptVersion, body.prompt_version_id)
        if not pv:
            raise HTTPException(404, "Prompt version not found")

    t0 = time.perf_counter()
    failure_reason = ""
    qs: list[dict] = []
    ev: dict = {}
    ev_repeat: dict = {}
    q_mode = "error"
    try:
        qs, q_mode, _ = generate_session_questions(
            db=db,
            target_role=body.target_role,
            difficulty="intermediate",
            n=sum(m["count"] for m in QA_MODES),
            resume_text=body.resume_text,
            jd_text=body.jd_text,
            modes=QA_MODES,
            prompt_version_id=pv.id if pv and pv.name == "question_generation" else None,
        )
        eval_kwargs = dict(
            db=db,
            question=qs[0]["question"] if qs else "What is an index in PostgreSQL?",
            topic=qs[0]["topic"] if qs else "PostgreSQL",
            answer_text=body.sample_answer,
            speech_metrics={"speaking_rate_wpm": 135.0, "filler_count": 0, "avg_pause_s": 0.4, "audio_quality_status": "good"},
            interview_mode="technical",
            expected_concepts_seed=(qs[0].get("expected_concepts") if qs else None) or None,
            resume_summary=body.resume_text,
            jd_summary=body.jd_text,
            allow_followup=True,
            prompt_version_id=pv.id if pv and pv.name == "answer_evaluation" else None,
        )
        ev = evaluate_turn_answer(**eval_kwargs)
        ev_repeat = evaluate_turn_answer(**eval_kwargs)  # repeated identical run -> consistency
        valid_schema = bool(qs) and isinstance(ev.get("rubric_scores"), dict) and len(ev["rubric_scores"]) == 8
    except Exception as ex:  # record the failure as a test result instead of a 500
        valid_schema = False
        failure_reason = f"{type(ex).__name__}: {ex}"[:500]

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    checks, diagnostics = _evaluate_qa_checks(body, qs, ev, ev_repeat, valid_schema)
    passed = all(checks.values())
    if not passed and not failure_reason:
        failure_reason = "Failed checks: " + ", ".join(k for k, v in checks.items() if not v)

    rec = InterviewerQATest(
        prompt_version_id=pv.id if pv else None,
        test_name=f"QA Suite ({q_mode}/{ev.get('evaluation_mode', 'n/a')})",
        input_payload={
            "target_role": body.target_role,
            "resume_text": body.resume_text,
            "jd_text": body.jd_text,
            "sample_answer": body.sample_answer,
            "modes": QA_MODES,
            "prompt": f"{pv.name}@{pv.version}" if pv else "active",
        },
        generated_output={
            "questions": qs[:6],
            "question_generation_mode": q_mode,
            "evaluation_mode": ev.get("evaluation_mode"),
            "model_identifier": ev.get("model_identifier"),
            "rubric_scores": ev.get("rubric_scores"),
            "technical_score": ev.get("technical_score"),
            "technical_score_repeat": ev_repeat.get("technical_score"),
            "missing_concepts": ev.get("missing_concepts"),
            "transcript_evidence": ev.get("transcript_evidence"),
            "diagnostics": diagnostics,
        },
        checks=checks,
        passed=passed,
        latency_ms=latency_ms,
        failure_reason=failure_reason,
        executed_by=user.id,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    audit(db, user.id, "interviewer_qa_run", f"qa_test:{rec.id}", f"passed={passed}")
    return {
        "id": rec.id,
        "test_name": rec.test_name,
        "checks": rec.checks,
        "passed": rec.passed,
        "latency_ms": rec.latency_ms,
        "failure_reason": rec.failure_reason,
        "generated_output": rec.generated_output,
    }


# ---------- Blind Human Evaluation of A/B ASR Experiments ----------
class BlindEvalIn(BaseModel):
    sample_id: int
    preferred_choice: str  # A|B|tie|neither
    correctness_a: int = Field(default=3, ge=1, le=5)
    correctness_b: int = Field(default=3, ge=1, le=5)
    intelligibility_a: int = Field(default=3, ge=1, le=5)
    intelligibility_b: int = Field(default=3, ge=1, le=5)
    missing_words_note: str = Field(default="", max_length=2000)
    comment: str = Field(default="", max_length=2000)


def _blind_pairs(db: Session, exp: Experiment, reviewer_id: int) -> list[dict]:
    """Deterministic per-reviewer A/B shuffling. The A/B -> model mapping never leaves the server
    before the reviewer submits; it is recomputed here on submission."""
    rows = db.scalars(select(ExperimentResult).where(ExperimentResult.experiment_id == exp.id)).all()
    by_sample: dict[int, dict[int, ExperimentResult]] = {}
    for r in rows:
        by_sample.setdefault(r.sample_id, {})[r.model_version_id] = r
    rng = random.Random(f"{exp.id}-{reviewer_id}")
    pairs = []
    for sid, mod_map in sorted(by_sample.items()):
        ra = mod_map.get(exp.model_a_version_id)
        rb = mod_map.get(exp.model_b_version_id)
        flip = rng.random() < 0.5  # consume RNG for every sample so order stays stable
        if not ra or not rb or ra.error or rb.error:
            continue
        cand_a, cand_b = (rb, ra) if flip else (ra, rb)
        pairs.append({
            "sample_id": sid,
            "option_a_hypothesis": cand_a.hypothesis,
            "option_b_hypothesis": cand_b.hypothesis,
            "mapping": {"A": cand_a.model_version_id, "B": cand_b.model_version_id},
        })
    return pairs


def _get_ab_experiment(db: Session, eid: int) -> Experiment:
    exp = db.get(Experiment, eid)
    if not exp or not exp.model_b_version_id:
        raise HTTPException(404, "Two-model A/B experiment not found")
    return exp


@router.get("/experiments/{eid}/blind-eval")
def get_blind_eval_items(
    eid: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    exp = _get_ab_experiment(db, eid)
    existing = db.scalars(
        select(BlindEvaluation).where(BlindEvaluation.experiment_id == exp.id, BlindEvaluation.reviewer_id == user.id)
    ).all()
    done = {b.sample_id for b in existing}
    pairs = _blind_pairs(db, exp, user.id)
    return {
        "experiment_id": exp.id,
        # Mapping is withheld for pending items and only revealed once the reviewer has rated them.
        "pairs": [
            {k: v for k, v in p.items() if k != "mapping"} | ({"mapping": p["mapping"]} if p["sample_id"] in done else {})
            for p in pairs
        ],
        "submitted": [
            {
                "id": b.id,
                "sample_id": b.sample_id,
                "preferred_choice": b.preferred_choice,
                "mapping": b.mapping,
                "correctness_a": b.correctness_a,
                "correctness_b": b.correctness_b,
                "intelligibility_a": b.intelligibility_a,
                "intelligibility_b": b.intelligibility_b,
                "missing_words_note": b.missing_words_note,
                "comment": b.comment,
            }
            for b in existing
        ],
        "model_preference": _preference_summary(exp, existing),
    }


def _preference_summary(exp: Experiment, evals: list[BlindEvaluation]) -> dict:
    """Aggregate this reviewer's de-anonymized preferences per model version."""
    wins = {exp.model_a_version_id: 0, exp.model_b_version_id: 0}
    ties = 0
    for b in evals:
        if b.preferred_choice in ("A", "B"):
            mv = (b.mapping or {}).get(b.preferred_choice)
            if mv in wins:
                wins[mv] += 1
        else:
            ties += 1
    return {"wins_by_model_version": {str(k): v for k, v in wins.items()}, "ties_or_neither": ties, "n": len(evals)}


@router.post("/experiments/{eid}/blind-eval", status_code=201)
def submit_blind_eval(
    eid: int,
    body: BlindEvalIn,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    exp = _get_ab_experiment(db, eid)
    if body.preferred_choice not in ("A", "B", "tie", "neither"):
        raise HTTPException(422, "preferred_choice must be A, B, tie, or neither")
    pair = next((p for p in _blind_pairs(db, exp, user.id) if p["sample_id"] == body.sample_id), None)
    if not pair:
        raise HTTPException(404, "Sample is not part of this experiment's comparable results")
    dup = db.scalar(
        select(BlindEvaluation).where(
            BlindEvaluation.experiment_id == exp.id,
            BlindEvaluation.reviewer_id == user.id,
            BlindEvaluation.sample_id == body.sample_id,
        )
    )
    if dup:
        raise HTTPException(409, "You have already rated this sample")
    rec = BlindEvaluation(
        experiment_id=exp.id,
        sample_id=body.sample_id,
        reviewer_id=user.id,
        preferred_choice=body.preferred_choice,
        mapping=pair["mapping"],
        correctness_a=body.correctness_a,
        correctness_b=body.correctness_b,
        intelligibility_a=body.intelligibility_a,
        intelligibility_b=body.intelligibility_b,
        missing_words_note=body.missing_words_note.strip(),
        comment=body.comment.strip(),
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    audit(db, user.id, "blind_eval_submit", f"experiment:{exp.id}", f"sample={body.sample_id},choice={body.preferred_choice}")
    return {"id": rec.id, "preferred_choice": rec.preferred_choice, "revealed_mapping": rec.mapping}
