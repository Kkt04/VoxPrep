import io
from tests.conftest import make_wav


def test_profile_resume_and_jd_flow(client, alice, bob):
    # Profile update
    r = client.put(
        "/api/workspace/profile",
        headers=alice,
        json={
            "headline": "Backend & Speech ML Engineer",
            "target_role": "Senior ML Systems Engineer",
            "experience_level": "senior",
            "years_experience": 5.5,
            "location": "San Francisco",
            "bio": "Building low-latency FastAPI and Whisper speech services.",
            "skills": ["Python", "FastAPI", "PostgreSQL", "Docker"],
            "preferred_topics": ["System Design", "ASR"],
        },
    )
    assert r.status_code == 200
    assert r.json()["target_role"] == "Senior ML Systems Engineer"

    # Resume upload
    resume_bytes = b"Alice Engineer\nSkills: Python, FastAPI, PostgreSQL, SQLAlchemy, Docker, Whisper, ASR\nBuilt real-time audio pipelines."
    up = client.post(
        "/api/workspace/resumes",
        headers=alice,
        files={"file": ("alice_resume.txt", resume_bytes, "text/plain")},
    )
    assert up.status_code == 201
    rid = up.json()["id"]
    assert "Python" in up.json()["parsed_skills"]
    assert "FastAPI" in up.json()["parsed_skills"]

    # Invalid resume type rejected
    bad = client.post(
        "/api/workspace/resumes",
        headers=alice,
        files={"file": ("bad.exe", b"mz", "application/octet-stream")},
    )
    assert bad.status_code == 415

    # Cross-user isolation on resume download/delete
    assert client.get(f"/api/workspace/resumes/{rid}/download", headers=bob).status_code == 404
    assert client.delete(f"/api/workspace/resumes/{rid}", headers=bob).status_code == 404
    assert client.get(f"/api/workspace/resumes/{rid}/download", headers=alice).status_code == 200

    # Job description analysis
    jd = client.post(
        "/api/workspace/job-descriptions",
        headers=alice,
        json={
            "title": "Staff Speech Infrastructure Engineer",
            "company": "Acme Audio",
            "raw_text": (
                "We are seeking an engineer skilled in Python, FastAPI, PostgreSQL, Kubernetes, "
                "Terraform, and Distributed Systems to scale real-time ASR evaluation pipelines."
            ),
        },
    )
    assert jd.status_code == 201
    jd_data = jd.json()
    assert "Python" in jd_data["matched_skills"]
    assert "Kubernetes" in jd_data["missing_skills"]
    assert jd_data["match_score"] is not None and jd_data["match_score"] > 0
    assert client.delete(f"/api/workspace/job-descriptions/{jd_data['id']}", headers=bob).status_code == 404


def test_question_bank_and_interview_end_to_end(client, alice, bob):
    # Question bank seeded & filterable
    qb = client.get("/api/workspace/question-bank?topic=FastAPI", headers=alice)
    assert qb.status_code == 200
    assert qb.json()["total"] >= 1

    # Create mock interview
    create = client.post(
        "/api/interviews",
        headers=alice,
        json={
            "title": "Backend Systems Practice",
            "target_role": "Backend Engineer",
            "difficulty": "intermediate",
            "question_count": 2,
            "focus_topics": ["FastAPI", "PostgreSQL"],
        },
    )
    assert create.status_code == 201
    session = create.json()
    sid = session["id"]
    assert len(session["turns"]) == 2
    first_turn = session["turns"][0]

    # Answer first turn with WAV audio + transcript + reference transcript
    wav = make_wav("clean", dur=3.0)
    ans = client.post(
        f"/api/interviews/{sid}/turns/{first_turn['id']}/answer",
        headers=alice,
        files={"audio": ("answer1.wav", wav, "audio/wav")},
        data={
            "answer_text": (
                "Um, basically to avoid blocking the FastAPI event loop, we use async endpoints for I/O "
                "and threadpool execution or background workers for CPU-bound audio analysis with connection pooling."
            ),
            "transcript_text": (
                "Um, basically to avoid blocking the FastAPI event loop, we use async endpoints for I/O "
                "and threadpool execution or background workers for CPU-bound audio analysis with connection pooling."
            ),
            "reference_transcript": (
                "to avoid blocking the FastAPI event loop we use async endpoints for IO "
                "and threadpool execution or background workers for CPU bound audio analysis with connection pooling"
            ),
            "generate_followup": "true",
        },
    )
    assert ans.status_code == 200
    ans_data = ans.json()
    t1 = ans_data["turn"]
    assert t1["has_audio"] is True
    assert t1["filler_count"] >= 2  # "um", "basically"
    assert t1["speaking_rate_wpm"] is not None and t1["speaking_rate_wpm"] > 0
    assert t1["audio_quality_status"] in ("good", "fair", "poor")
    assert t1["wer"] is not None
    assert len(t1["waveform_peaks"]) > 10
    assert t1["overall_score"] is not None

    # Audio replay works for alice and 404s for bob
    assert client.get(f"/api/interviews/{sid}/turns/{first_turn['id']}/audio", headers=alice).status_code == 200
    assert client.get(f"/api/interviews/{sid}/turns/{first_turn['id']}/audio", headers=bob).status_code == 404
    assert client.get(f"/api/interviews/{sid}", headers=bob).status_code == 404

    # Complete interview
    comp = client.post(f"/api/interviews/{sid}/complete", headers=alice)
    assert comp.status_code == 200
    comp_data = comp.json()
    assert comp_data["status"] == "completed"
    assert comp_data["overall_score"] is not None
    assert comp_data["report_summary"]

    # Downloadable markdown report
    md = client.get(f"/api/interviews/{sid}/report?format=md", headers=alice)
    assert md.status_code == 200 and "VoxPrep AI Evaluation Report" in md.text

    # Dashboard reflects real database state for alice, empty for bob
    dash_alice = client.get("/api/workspace/dashboard", headers=alice).json()
    assert dash_alice["overview"]["completed_interviews"] >= 1
    assert dash_alice["overview"]["questions_answered"] >= 1
    assert dash_alice["speech_snapshot"]["total_filler_words"] >= 2
    assert dash_alice["speech_snapshot"]["has_verified_reference"] is True
    assert len(dash_alice["recent_sessions"]) >= 1
    assert len(dash_alice["recent_activity"]) >= 1

    dash_bob = client.get("/api/workspace/dashboard", headers=bob).json()
    assert dash_bob["overview"]["total_interviews"] == 0
    assert dash_bob["overview"]["avg_overall_score"] is None
    assert dash_bob["speech_snapshot"]["has_verified_reference"] is False


def test_speech_transcribe_waveform_and_admin_qa(client, alice, reviewer, admin):
    # Dataset sample waveform + speech transcribe (mock ASR enabled in test env)
    ds = client.post("/api/datasets", json={"name": "speech-test"}, headers=alice).json()["id"]
    sample = client.post(
        f"/api/datasets/{ds}/samples",
        headers=alice,
        files={"file": ("clip1.wav", make_wav("clean"), "audio/wav")},
        data={"reference_text": "hello world", "language": "en", "condition": "clean"},
    ).json()

    wf = client.get(f"/api/samples/{sample['id']}/waveform", headers=alice)
    assert wf.status_code == 200 and len(wf.json()["peaks"]) > 10

    tr = client.post(
        "/api/speech/transcribe",
        headers=alice,
        data={"sample_id": str(sample["id"]), "provider": "mock"},
    )
    assert tr.status_code == 200
    assert tr.json()["provider"] == "mock"
    assert tr.json()["wer"] is not None

    # Admin analytics, users, QA assignments, settings
    assert client.get("/api/admin/analytics", headers=alice).status_code == 403
    assert client.get("/api/admin/settings", headers=reviewer).status_code == 403

    an = client.get("/api/admin/analytics", headers=admin)
    assert an.status_code == 200 and an.json()["users"]["total"] >= 3

    users = client.get("/api/admin/users", headers=admin).json()
    rev_id = next(u["id"] for u in users["items"] if u["role"] == "reviewer")

    qa = client.post(
        "/api/qa/assignments",
        headers=admin,
        json={"title": "Review speech-test dataset", "dataset_id": ds, "assignee_id": rev_id, "priority": "high"},
    )
    assert qa.status_code == 201
    qa_id = qa.json()["id"]

    qa_list = client.get("/api/qa/assignments", headers=reviewer).json()
    assert any(item["id"] == qa_id for item in qa_list)
    assert client.patch(f"/api/qa/assignments/{qa_id}", headers=reviewer, json={"status": "in_review"}).status_code == 200

    s_put = client.put("/api/admin/settings", headers=admin, json={"settings": {"default_question_count": 6}})
    assert s_put.status_code == 200
    assert any(s["key"] == "default_question_count" and s["value"] == 6 for s in s_put.json())
