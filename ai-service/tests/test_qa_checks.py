"""Ported from the QA-check unit tests at the bottom of backend/tests/test_z_enhancements.py, via POST /v1/qa/checks."""
from app.services.qa.checks import QA_MODES, evaluate_qa_checks

RESUME = "Built FastAPI services backed by PostgreSQL."
JD = "Backend role using FastAPI and Docker."
ANSWER = "An index speeds up reads but adds storage overhead."


def _body(questions, evaluation, repeat, **kw):
    b = {"target_role": "Backend Engineer", "resume_text": RESUME, "jd_text": JD, "sample_answer": ANSWER, "modes": QA_MODES,
         "questions": questions, "evaluation": evaluation, "evaluation_repeat": repeat, "valid_schema": True}
    b.update(kw)
    return b


def test_qa_checks_detect_invented_skills_unsupported_evidence_and_inconsistency(client, auth):
    qs = [
        {"question": "How did you tune PostgreSQL indexes in your FastAPI service?", "interview_mode": "technical", "difficulty": "intermediate", "grounded_in": "resume"},
        {"question": "Design a scalable upload pipeline with Docker.", "interview_mode": "system_design", "difficulty": "intermediate", "grounded_in": "jd"},
        {"question": "Tell me about the Kubernetes cluster you ran in production.", "interview_mode": "resume_based", "difficulty": "intermediate", "grounded_in": "resume"},
    ]
    ev = {
        "rubric_scores": {str(k): 5 for k in range(8)},
        "technical_score": 70.0,
        "transcript_evidence": ["adds storage overhead", "uses a hash join"],
        "missing_concepts": ["storage overhead"],
        "followup_question": "What about write amplification for index storage?",
    }
    r = client.post("/v1/qa/checks", json=_body(qs, ev, {"technical_score": 82.0}), headers=auth)
    assert r.status_code == 200
    checks, diag = r.json()["checks"], r.json()["diagnostics"]
    assert len(checks) == 11
    assert checks["valid_schema"] and checks["no_duplicates"] and checks["mode_followed"]
    assert checks["resume_relevant"] and checks["jd_relevant"]
    assert checks["no_invented_skills"] is False and "Kubernetes" in diag["invented_skills"]
    assert checks["evidence_supported"] is False and diag["unsupported_quotes"] == ["uses a hash join"]
    assert checks["no_false_missing_concepts"] is False
    assert checks["consistent_evaluation"] is False and diag["consistency_delta"] == 12.0
    assert checks["context_retained"] is True


def test_qa_checks_pass_on_clean_output(client, auth):
    qs = [
        {"question": "How do PostgreSQL indexes work?", "interview_mode": "technical", "difficulty": "intermediate"},
        {"question": "Explain FastAPI dependency injection.", "interview_mode": "technical", "difficulty": "intermediate"},
        {"question": "Design a Docker-based deployment.", "interview_mode": "system_design", "difficulty": "intermediate"},
        {"question": "Walk me through your FastAPI and PostgreSQL service.", "interview_mode": "resume_based", "difficulty": "intermediate"},
    ]
    ev = {"technical_score": 74.0, "transcript_evidence": ["adds storage overhead"], "missing_concepts": ["write amplification"], "followup_question": None}
    r = client.post("/v1/qa/checks", json=_body(qs, ev, {"technical_score": 74.0}), headers=auth)
    checks = r.json()["checks"]
    assert all(checks.values()), checks


def test_qa_checks_empty_output_fails_and_modes_default():
    checks, _ = evaluate_qa_checks({"resume_text": RESUME, "jd_text": JD, "sample_answer": ANSWER, "modes": []}, [], {}, {}, False)
    assert not any([checks["valid_schema"], checks["no_duplicates"], checks["mode_followed"], checks["consistent_evaluation"]])
