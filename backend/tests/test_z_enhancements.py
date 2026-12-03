import io
import numpy as np
import soundfile as sf
from tests.conftest import make_wav


def test_readiness_assessment_and_preparation_plan(client, alice):
    # Fetch questionnaire
    q_res = client.get("/api/workspace/assessment/questions", headers=alice)
    assert q_res.status_code == 200
    assert len(q_res.json()["technical_questions"]) >= 5
    assert len(q_res.json()["interview_modes"]) == 8

    # Save partial progress
    prog = client.put(
        "/api/workspace/assessment/progress",
        headers=alice,
        json={"current_step": 2, "responses": {"target_role": "Backend Developer", "experience_level": "intermediate"}},
    )
    assert prog.status_code == 200 and prog.json()["current_step"] == 2

    # Submit complete assessment with intentional PostgreSQL miss despite high confidence (5/5)
    sub = client.post(
        "/api/workspace/assessment/submit",
        headers=alice,
        json={
            "current_step": 5,
            "responses": {
                "target_role": "Backend Developer",
                "experience_level": "intermediate",
                "education": "B.S. Computer Science",
                "skills": ["Python", "FastAPI", "PostgreSQL"],
                "confidence_ratings": {"PostgreSQL": 5, "FastAPI": 4},
                "struggle_areas": ["System Design"],
                "goals": "Crack senior backend interviews",
                "preferred_interview_language": "English",
                "target_companies": ["Acme Cloud"],
                "quiz_answers": {
                    "q_db_index": "b",  # wrong
                    "q_api_async": "b",  # right
                    "q_sys_design": "a",  # right
                    "q_asr_wer": "b",  # right
                    "q_dsa_complex": "b",  # right
                    "q_frontend_react": "a",  # right
                },
            },
        },
    )
    assert sub.status_code == 201
    rp = sub.json()["readiness_profile"]
    assert rp["objective_quiz_score"] < 100.0
    assert "PostgreSQL" in rp["knowledge_gaps"]
    assert any("Calibration gap in PostgreSQL" in item for item in rp["improvement_areas"])

    # Generate 7-day preparation plan
    plan_res = client.post("/api/workspace/plan/generate", headers=alice, json={"duration_days": 7})
    assert plan_res.status_code == 201
    plan = plan_res.json()["plan"]
    assert len(plan["tasks"]) == 7

    # Update task status & due_date
    t1 = plan["tasks"][0]
    upd = client.patch(
        f"/api/workspace/plan/tasks/{t1['id']}",
        headers=alice,
        json={"status": "completed", "due_date": "2026-12-10", "notes": "Reviewed B-tree write amplification"},
    )
    assert upd.status_code == 200 and upd.json()["status"] == "completed"


def test_resume_claims_multi_mode_interview_compare_and_replay(client, alice, bob, reviewer):
    # Upload structured resume with projects & quantified claims
    resume_txt = (
        "Alice Rivera\n"
        "Experience\n"
        "- Improved FastAPI endpoint latency by 45% using PostgreSQL composite indexing and connection pooling.\n"
        "Projects\n"
        "- Built real-time Whisper ASR audio quality pipeline handling 2000 samples with Librosa and NumPy.\n"
    ).encode()
    up = client.post(
        "/api/workspace/resumes",
        headers=alice,
        files={"file": ("alice_structured.txt", resume_txt, "text/plain")},
    )
    assert up.status_code == 201
    claims = up.json()["claims"]
    assert len(claims) >= 2
    claim_id = claims[0]["id"]

    # Edit claim & enforce cross-user isolation
    assert client.patch(f"/api/workspace/claims/{claim_id}", headers=bob, json={"title": "Hacked"}).status_code == 404
    patched = client.patch(
        f"/api/workspace/claims/{claim_id}",
        headers=alice,
        json={"quantified_impact": "45% latency reduction"},
    )
    assert patched.status_code == 200 and patched.json()["quantified_impact"] == "45% latency reduction"

    # Create combined multi-mode interview (technical + project_deep_dive + hr)
    iv1 = client.post(
        "/api/interviews",
        headers=alice,
        json={
            "title": "Multi-Mode Session 1",
            "target_role": "Backend Developer",
            "difficulty": "intermediate",
            "modes": [
                {"mode": "technical", "count": 1, "duration_minutes": 10},
                {"mode": "project_deep_dive", "count": 1, "duration_minutes": 10},
                {"mode": "hr", "count": 1, "duration_minutes": 5},
            ],
            "interviewer_persona": "staff_engineer",
            "interview_language": "English",
            "planned_duration_minutes": 25,
            "selected_claim_ids": [claim_id],
        },
    )
    assert iv1.status_code == 201
    s1 = iv1.json()
    assert len(s1["turns"]) == 3
    assert s1["turns"][0]["interview_mode"] == "technical"
    assert s1["turns"][1]["interview_mode"] == "project_deep_dive"
    assert s1["turns"][2]["interview_mode"] == "hr"

    # Submit answer with evidence & audio
    t1 = s1["turns"][0]
    ans = client.post(
        f"/api/interviews/{s1['id']}/turns/{t1['id']}/answer",
        headers=alice,
        files={"audio": ("turn1.wav", make_wav("clean", dur=2.0), "audio/wav")},
        data={
            "answer_text": "We use async endpoints for I/O and threadpool execution for CPU-bound work because blocking the event loop stalls concurrency.",
            "transcript_text": "We use async endpoints for I/O and threadpool execution for CPU-bound work because blocking the event loop stalls concurrency.",
            "generate_followup": "false",
        },
    )
    assert ans.status_code == 200
    t_res = ans.json()["turn"]
    assert len(t_res["rubric_scores"]) == 8
    assert len(t_res["transcript_evidence"]) >= 1
    assert t_res["word_timestamps"]
    assert t_res["prompt_version"] == "v2.0"

    # Notes & bookmarks in Replay Studio
    note = client.post(
        f"/api/interviews/{s1['id']}/notes",
        headers=alice,
        json={"turn_id": t1["id"], "timestamp_s": 0.8, "note_text": "Clarify worker queue sizing here"},
    )
    assert note.status_code == 201
    bm = client.post(
        f"/api/interviews/{s1['id']}/bookmarks",
        headers=alice,
        json={"turn_id": t1["id"], "label": "Async event loop", "needs_revision": True},
    )
    assert bm.status_code == 200 and bm.json()["needs_revision"] is True

    # Reviewer human evaluation on alice's turn
    rev = client.patch(
        f"/api/interviews/{s1['id']}/turns/{t1['id']}/review",
        headers=reviewer,
        json={"human_review_score": 84.0, "human_review_comment": "Good intuition on event loop blocking; mention connection pool limits."},
    )
    assert rev.status_code == 200 and rev.json()["human_review_score"] == 84.0

    # Complete s1 & create s2 to verify interview comparison
    assert client.post(f"/api/interviews/{s1['id']}/complete", headers=alice).status_code == 200
    iv2 = client.post(
        "/api/interviews",
        headers=alice,
        json={"title": "Follow-up Session 2", "target_role": "Backend Developer", "difficulty": "intermediate", "question_count": 1},
    ).json()
    t2 = iv2["turns"][0]
    client.post(
        f"/api/interviews/{iv2['id']}/turns/{t2['id']}/answer",
        headers=alice,
        data={"answer_text": "Detailed architecture explanation covering storage overhead, B-tree lookup speedup, and connection pooling trade-offs.", "generate_followup": "false"},
    )
    client.post(f"/api/interviews/{iv2['id']}/complete", headers=alice)

    cmp_res = client.get(f"/api/interviews/compare?session_a={s1['id']}&session_b={iv2['id']}", headers=alice)
    assert cmp_res.status_code == 200 and cmp_res.json()["rubric_compatible"] is True

    # Dashboard includes readiness & active plan
    dash = client.get("/api/workspace/dashboard", headers=alice).json()
    assert dash["readiness"]["completed"] is True
    assert dash["preparation_plan"] is not None


def test_interviewer_qa_prompts_and_blind_eval(client, alice, reviewer, admin):
    # Candidate blocked from ML Lab QA & prompts
    assert client.get("/api/ml-lab/prompts", headers=alice).status_code == 403
    assert client.post("/api/ml-lab/qa-tests/run", headers=alice, json={}).status_code == 403

    # Prompt list & creation
    prompts = client.get("/api/ml-lab/prompts", headers=reviewer)
    assert prompts.status_code == 200 and len(prompts.json()) >= 3
    new_p = client.post(
        "/api/ml-lab/prompts",
        headers=admin,
        json={
            "name": "answer_evaluation",
            "version": "v2.1-strict",
            "system_prompt": "Strict evidence-based evaluator requiring verbatim transcript quotes and zero hallucinated concepts.",
            "is_active": True,
        },
    )
    assert new_p.status_code == 201

    # Run real Interviewer QA test suite
    qa_run = client.post("/api/ml-lab/qa-tests/run", headers=reviewer, json={"prompt_version_id": new_p.json()["id"]})
    assert qa_run.status_code == 201
    assert qa_run.json()["checks"]["valid_schema"] is True
    assert qa_run.json()["checks"]["no_duplicates"] is True

    qa_summary = client.get("/api/ml-lab/qa-tests", headers=reviewer).json()
    assert qa_summary["reliability"]["total_runs"] >= 1

    # Blind human evaluation on an A/B experiment
    ds = client.post("/api/datasets", json={"name": "blind-ds"}, headers=reviewer).json()["id"]
    sr = 16000
    t = np.arange(sr) / sr
    buf = io.BytesIO()
    sf.write(buf, (0.25 * np.sin(2 * np.pi * 220 * t)).astype("float32"), sr, format="WAV")
    samp = client.post(
        f"/api/datasets/{ds}/samples",
        headers=reviewer,
        files={"file": ("b1.wav", buf.getvalue(), "audio/wav")},
        data={"reference_text": "hello world", "language": "en", "condition": "clean"},
    ).json()

    m1 = client.post("/api/models", json={"name": "blind-m1", "provider": "mock"}, headers=admin).json()["id"]
    m2 = client.post("/api/models", json={"name": "blind-m2", "provider": "mock"}, headers=admin).json()["id"]
    v1 = client.post(f"/api/models/{m1}/versions", json={"version": "1", "config": {"default_text": "hello world"}}, headers=admin).json()["id"]
    v2 = client.post(f"/api/models/{m2}/versions", json={"version": "1", "config": {"default_text": "hello"}}, headers=admin).json()["id"]
    exp = client.post("/api/experiments", json={"dataset_id": ds, "model_a_version_id": v1, "model_b_version_id": v2}, headers=reviewer).json()["id"]
    assert client.post(f"/api/experiments/{exp}/run", headers=reviewer).status_code == 200

    blind_items = client.get(f"/api/experiments/{exp}/blind-eval", headers=reviewer)
    assert blind_items.status_code == 200 and len(blind_items.json()["pairs"]) == 1
    pair = blind_items.json()["pairs"][0]
    # Blind: the model mapping must not be sent before the reviewer rates the pair
    assert "mapping" not in pair

    payload = {
        "sample_id": samp["id"],
        "preferred_choice": "A",
        "mapping": {"A": 999, "B": 998},  # client-supplied mapping is ignored
        "correctness_a": 5,
        "correctness_b": 3,
        "intelligibility_a": 5,
        "intelligibility_b": 4,
        "comment": "Option A captured complete phrase",
    }
    sub = client.post(f"/api/experiments/{exp}/blind-eval", headers=reviewer, json=payload)
    assert sub.status_code == 201
    revealed = sub.json()["revealed_mapping"]
    assert set(revealed.values()) == {v1, v2}

    # Duplicate submission for same sample is rejected
    assert client.post(f"/api/experiments/{exp}/blind-eval", headers=reviewer, json=payload).status_code == 409

    after = client.get(f"/api/experiments/{exp}/blind-eval", headers=reviewer).json()
    assert after["pairs"][0]["mapping"] == revealed
    assert after["model_preference"]["n"] == 1


# ---------- Interviewer QA check logic (pure, no LLM) ----------
def _qa_body(**kw):
    from app.api.routers.ml_lab import QATestRunIn
    return QATestRunIn(**kw)


def test_qa_checks_detect_invented_skills_unsupported_evidence_and_inconsistency():
    from app.api.routers.ml_lab import _evaluate_qa_checks

    body = _qa_body(
        resume_text="Built FastAPI services backed by PostgreSQL.",
        jd_text="Backend role using FastAPI and Docker.",
        sample_answer="An index speeds up reads but adds storage overhead.",
    )
    qs = [
        {"question": "How did you tune PostgreSQL indexes in your FastAPI service?", "interview_mode": "technical", "difficulty": "intermediate", "grounded_in": "resume"},
        {"question": "Design a scalable upload pipeline with Docker.", "interview_mode": "system_design", "difficulty": "intermediate", "grounded_in": "jd"},
        {"question": "Tell me about the Kubernetes cluster you ran in production.", "interview_mode": "resume_based", "difficulty": "intermediate", "grounded_in": "resume"},
    ]
    ev = {
        "rubric_scores": {k: 5 for k in range(8)},
        "technical_score": 70.0,
        "transcript_evidence": ["adds storage overhead", "uses a hash join"],  # second quote is not in the answer
        "missing_concepts": ["storage overhead"],  # actually present -> false missing
        "followup_question": "What about write amplification for index storage?",
    }
    ev_repeat = {"technical_score": 82.0}

    checks, diag = _evaluate_qa_checks(body, qs, ev, ev_repeat, valid_schema=True)
    assert checks["valid_schema"] and checks["no_duplicates"] and checks["mode_followed"]
    assert checks["resume_relevant"] and checks["jd_relevant"]
    assert checks["no_invented_skills"] is False and "Kubernetes" in diag["invented_skills"]
    assert checks["evidence_supported"] is False and diag["unsupported_quotes"] == ["uses a hash join"]
    assert checks["no_false_missing_concepts"] is False
    assert checks["consistent_evaluation"] is False and diag["consistency_delta"] == 12.0
    assert checks["context_retained"] is True


def test_qa_checks_pass_on_clean_output():
    from app.api.routers.ml_lab import _evaluate_qa_checks

    body = _qa_body(
        resume_text="Built FastAPI services backed by PostgreSQL.",
        jd_text="Backend role using FastAPI and Docker.",
        sample_answer="An index speeds up reads but adds storage overhead.",
    )
    qs = [
        {"question": "How do PostgreSQL indexes work?", "interview_mode": "technical", "difficulty": "intermediate"},
        {"question": "Explain FastAPI dependency injection.", "interview_mode": "technical", "difficulty": "intermediate"},
        {"question": "Design a Docker-based deployment.", "interview_mode": "system_design", "difficulty": "intermediate"},
        {"question": "Walk me through your FastAPI and PostgreSQL service.", "interview_mode": "resume_based", "difficulty": "intermediate"},
    ]
    ev = {"technical_score": 74.0, "transcript_evidence": ["adds storage overhead"], "missing_concepts": ["write amplification"], "followup_question": None}
    checks, _ = _evaluate_qa_checks(body, qs, ev, {"technical_score": 74.0}, valid_schema=True)
    assert all(checks.values()), checks


def test_qa_run_uses_requested_prompt_version(client, admin):
    created = client.post(
        "/api/ml-lab/prompts",
        headers=admin,
        json={
            "name": "answer_evaluation",
            "version": "qa-candidate-1",
            "system_prompt": "Evaluate strictly against the rubric and cite transcript evidence verbatim.",
            "is_active": False,
        },
    )
    assert created.status_code == 201
    pid = created.json()["id"]
    run = client.post("/api/ml-lab/qa-tests/run", headers=admin, json={"prompt_version_id": pid})
    assert run.status_code == 201
    listed = client.get("/api/ml-lab/qa-tests", headers=admin).json()
    rec = next(r for r in listed["runs"] if r["id"] == run.json()["id"])
    assert rec["prompt_version_id"] == pid
    assert "consistent_evaluation" in rec["checks"] and "no_invented_skills" in rec["checks"]
    assert listed["reliability"]["evaluation_consistency_rate"] is not None

    assert client.post("/api/ml-lab/qa-tests/run", headers=admin, json={"prompt_version_id": 99999}).status_code == 404


def test_failed_login_rate_limit(client):
    from app.core.ratelimit import failed_login_limiter

    email = "bruteforce-target@test.io"
    client.post("/api/auth/register", json={"email": email, "name": "Target", "password": "CorrectHorse1!"})
    codes = [
        client.post("/api/auth/login", json={"email": email, "password": "wrong-pass"}).status_code
        for _ in range(failed_login_limiter.max_events + 1)
    ]
    assert codes[: failed_login_limiter.max_events] == [401] * failed_login_limiter.max_events
    assert codes[-1] == 429
    # Even the correct password is refused while blocked
    assert client.post("/api/auth/login", json={"email": email, "password": "CorrectHorse1!"}).status_code == 429
    failed_login_limiter.reset(f"testclient|{email}")
    assert client.post("/api/auth/login", json={"email": email, "password": "CorrectHorse1!"}).status_code == 200
