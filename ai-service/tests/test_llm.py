"""LLM endpoints. Where Groq is "configured", it is MOCKED via httpx.MockTransport (GroqService.default_transport)."""
import json

import httpx
import pytest

from app.services.llm.groq_service import GroqService

RUBRIC = {k: 7 for k in ("technical_correctness", "relevance", "completeness", "conceptual_understanding",
                         "logical_reasoning", "problem_solving", "explanation_quality", "communication_clarity")}
ANSWER = "An index speeds up reads because it avoids a full table scan. However it adds storage overhead."


@pytest.fixture()
def mock_groq(monkeypatch):
    """Configure Groq env and route every GroqService call to a MOCK transport returning `payload`."""
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.setenv("GROQ_MODEL", "mock-model")
    state = {"payload": None, "requests": []}

    def handler(req):
        state["requests"].append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(state["payload"])}}]})

    monkeypatch.setattr(GroqService, "default_transport", httpx.MockTransport(handler))
    return state


def _eval_body(**kw):
    body = {"question": "How do PostgreSQL indexes work?", "topic": "PostgreSQL", "answer_text": ANSWER,
            "speech_metrics": {"speaking_rate_wpm": 130, "filler_count": 0}, "interview_mode": "technical",
            "expected_concepts": ["storage overhead", "write amplification"], "resume_summary": "", "jd_summary": "",
            "allow_followup": True, "prompt": {"version": "v7", "system_prompt": None}}
    body.update(kw)
    return body


EVAL_KEYS = {"technical_score", "communication_score", "overall_score", "rubric_scores", "correct_concepts", "missing_concepts",
             "incorrect_statements", "explanation_gap", "transcript_evidence", "suggested_answer", "feedback",
             "followup_question", "evaluation_mode", "prompt_version", "model_identifier"}


def test_evaluate_guards_with_mocked_groq(client, auth, mock_groq):
    mock_groq["payload"] = {
        "technical_score": 70, "communication_score": 80, "overall_score": 74, "rubric_scores": RUBRIC,
        "correct_concepts": ["read speed"],
        "missing_concepts": ["storage overhead", "write amplification"],  # first is in the answer -> false missing
        "transcript_evidence": ["it adds storage overhead", "uses a hash join"],  # second is invented
        "feedback": "ok", "followup_question": "What about write amplification?",
    }
    r = client.post("/v1/llm/evaluate", json=_eval_body(prompt={"version": "v7", "system_prompt": "CUSTOM SYSTEM"}), headers=auth)
    j = r.json()
    assert r.status_code == 200 and set(j) == EVAL_KEYS
    assert j["missing_concepts"] == ["write amplification"]
    assert j["transcript_evidence"] == ["it adds storage overhead"]
    assert j["evaluation_mode"] == "groq" and j["prompt_version"] == "v7" and j["model_identifier"] == "mock-model"
    assert mock_groq["requests"][0]["messages"][0]["content"].startswith("CUSTOM SYSTEM")
    assert mock_groq["requests"][0]["model"] == "mock-model"


def test_evaluate_followup_suppressed(client, auth, mock_groq):
    mock_groq["payload"] = {"technical_score": 50, "communication_score": 50, "overall_score": 50, "rubric_scores": RUBRIC,
                            "feedback": "x", "followup_question": "Why?"}
    j = client.post("/v1/llm/evaluate", json=_eval_body(allow_followup=False), headers=auth).json()
    assert j["followup_question"] is None


def test_evaluate_invalid_groq_output_falls_back(client, auth, mock_groq, monkeypatch):
    monkeypatch.setattr("app.services.llm.groq_service.time.sleep", lambda s: None)
    mock_groq["payload"] = {"nope": 1}
    j = client.post("/v1/llm/evaluate", json=_eval_body(), headers=auth).json()
    assert j["evaluation_mode"] == "heuristic_fallback"


def test_evaluate_heuristic_fallback_unconfigured(client, auth):
    r = client.post("/v1/llm/evaluate", json=_eval_body(), headers=auth)
    j = r.json()
    assert r.status_code == 200 and set(j) == EVAL_KEYS
    assert j["evaluation_mode"] == "heuristic_fallback" and j["model_identifier"] == "deterministic_rubric_v2"
    assert j["prompt_version"] == "v7" and len(j["rubric_scores"]) == 8
    assert j["correct_concepts"] == ["storage overhead"] and j["missing_concepts"] == ["write amplification"]
    assert all(q.lower() in ANSWER.lower() for q in j["transcript_evidence"])
    assert "write amplification" in j["followup_question"]


def test_evaluate_hr_star_defaults(client, auth):
    j = client.post("/v1/llm/evaluate", json=_eval_body(interview_mode="hr", expected_concepts=[], answer_text="I led the team."), headers=auth).json()
    assert "measurable result" in j["missing_concepts"]


def test_simple_questions_503_unconfigured(client, auth):
    r = client.post("/v1/llm/questions/simple", json={"resume_summary": "r" * 30, "jd_summary": "j" * 30, "n": 2, "difficulty": "easy"}, headers=auth)
    assert r.status_code == 503 and "not configured" in r.json()["detail"]


def test_simple_questions_mocked(client, auth, mock_groq):
    mock_groq["payload"] = {"questions": [{"question": "Q?", "topic": "T", "difficulty": "easy", "grounded_in": "resume"}]}
    r = client.post("/v1/llm/questions/simple", json={"resume_summary": "r" * 30, "jd_summary": "j" * 30, "n": 1, "difficulty": "easy"}, headers=auth)
    assert r.status_code == 200 and r.json()["questions"][0]["grounded_in"] == "resume"


BANK = [
    {"topic": "PostgreSQL", "difficulty": "intermediate", "category": "technical", "question_text": "How do PostgreSQL indexes work?",
     "expected_points": ["B-tree", "write cost"], "tags": ["postgresql", "sql"]},
    {"topic": "System Design", "difficulty": "intermediate", "category": "system_design", "question_text": "Design a URL shortener.",
     "expected_points": ["hashing", "caching"], "tags": ["system design"]},
    {"topic": "Behavioral", "difficulty": "easy", "category": "behavioral", "question_text": "Tell me about a conflict.",
     "expected_points": [], "tags": []},
]
CLAIMS = [{"claim_type": "project", "title": "ASR pipeline", "claim_text": "Built an ASR pipeline with Whisper and Docker", "technologies": ["Whisper", "Docker"]}]


def _session_body(**kw):
    body = {"target_role": "Backend Engineer", "difficulty": "intermediate", "n": 3,
            "resume_text": "Built FastAPI services backed by PostgreSQL.", "jd_text": "Backend role using PostgreSQL and Docker.",
            "focus_topics": [], "modes": [{"mode": "technical", "count": 1, "duration_minutes": 5},
                                          {"mode": "system_design", "count": 1, "duration_minutes": 5},
                                          {"mode": "resume_based", "count": 1, "duration_minutes": 5}],
            "persona": "structured_panel", "language": "English", "claims": CLAIMS, "question_bank": BANK,
            "prompt": {"version": "qg-3", "system_prompt": None}}
    body.update(kw)
    return body


def test_session_questions_bank_fallback(client, auth):
    j = client.post("/v1/llm/questions/session", json=_session_body(), headers=auth).json()
    assert j["mode"] == "question_bank_fallback" and j["prompt_version"] == "qg-3"
    qs = j["questions"]
    assert [q["interview_mode"] for q in qs] == ["technical", "system_design", "resume_based"]
    assert qs[0]["question"] == "How do PostgreSQL indexes work?" and qs[0]["expected_concepts"] == ["B-tree", "write cost"]
    assert qs[1]["question"] == "Design a URL shortener."
    assert "Whisper" in qs[2]["question"] and qs[2]["grounded_in"] == "Resume claim: ASR pipeline"
    assert all(set(q) == {"question", "topic", "difficulty", "grounded_in", "interview_mode", "expected_concepts"} for q in qs)


def test_session_questions_groq_dedupes(client, auth, mock_groq):
    q = {"question": "Same?", "topic": "T", "difficulty": "intermediate", "grounded_in": "jd", "interview_mode": "technical", "expected_concepts": []}
    mock_groq["payload"] = {"questions": [q, dict(q, question="same? "), dict(q, question="Other?")]}
    j = client.post("/v1/llm/questions/session", json=_session_body(prompt={"version": "qg-9", "system_prompt": "SYS"}), headers=auth).json()
    assert j["mode"] == "groq" and j["prompt_version"] == "qg-9"
    assert [x["question"] for x in j["questions"]] == ["Same?", "Other?"]
    assert mock_groq["requests"][0]["messages"][0]["content"].startswith("SYS")


def test_jd_analyze_heuristic_and_mocked_groq(client, auth, monkeypatch):
    body = {"jd_text": "We need Python and Docker and Kubernetes experience for this backend role.", "resume_skills": ["Python"], "resume_summary": ""}
    j = client.post("/v1/llm/jd-analyze", json=body, headers=auth).json()
    assert j["analysis_mode"] == "heuristic_fallback" and j["matched_skills"] == ["Python"] and j["match_score"] == pytest.approx(33.3)
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setenv("GROQ_MODEL", "m")
    out = {"extracted_skills": ["Python"], "key_requirements": ["x"], "matched_skills": ["Python"], "missing_skills": [], "match_score": 90, "analysis_summary": "s"}
    monkeypatch.setattr(GroqService, "default_transport", httpx.MockTransport(
        lambda req: httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(out)}}]})))
    assert client.post("/v1/llm/jd-analyze", json=body, headers=auth).json()["analysis_mode"] == "groq"


TURNS = [
    {"turn_index": 0, "topic": "PostgreSQL", "technical_score": 80.0, "communication_score": 70.0, "overall_score": 76.0, "missing_concepts": [], "feedback": "ok"},
    {"turn_index": 1, "topic": "PostgreSQL", "technical_score": 60.0, "communication_score": 70.0, "overall_score": 64.0, "missing_concepts": ["vacuum"], "feedback": "ok"},
    {"turn_index": 2, "topic": "Docker", "technical_score": 50.0, "communication_score": 60.0, "overall_score": 54.0, "missing_concepts": ["layers"], "feedback": "ok"},
]
REPORT_KEYS = {"report_summary", "strengths", "improvements", "recommended_topics", "skill_scores", "evaluation_mode", "prompt_version"}


def test_report_heuristic(client, auth):
    j = client.post("/v1/llm/report", json={"title": "S", "target_role": "Backend", "turns": TURNS, "prompt": {"version": "r1", "system_prompt": None}}, headers=auth).json()
    assert set(j) == REPORT_KEYS and j["evaluation_mode"] == "heuristic_fallback" and j["prompt_version"] == "r1"
    assert j["skill_scores"] == {"PostgreSQL": 70.0, "Docker": 50.0}
    assert "Docker" in j["recommended_topics"]


def test_report_empty_and_mocked(client, auth, mock_groq):
    mock_groq["payload"] = {"report_summary": "good", "strengths": ["a"], "improvements": ["b"], "recommended_topics": ["c"]}
    j = client.post("/v1/llm/report", json={"title": "S", "target_role": "Backend", "turns": TURNS, "prompt": {"version": "r2"}}, headers=auth).json()
    assert set(j) == REPORT_KEYS and j["evaluation_mode"] == "groq" and j["skill_scores"]["Docker"] == 50.0


def test_report_no_turns(client, auth):
    j = client.post("/v1/llm/report", json={"title": "S", "target_role": "R", "turns": [], "prompt": {"version": "r1"}}, headers=auth).json()
    assert j["skill_scores"] == {} and j["strengths"] == []


def test_reference_answer_reaches_the_llm_as_grading_guide(client, auth, mock_groq):
    mock_groq["payload"] = {"technical_score": 60, "communication_score": 60, "overall_score": 60, "rubric_scores": RUBRIC, "feedback": "x"}
    ref = "Indexes trade write cost and storage for faster reads; B-tree by default."
    client.post("/v1/llm/evaluate", json=_eval_body(reference_answer=ref), headers=auth)
    user_msg = mock_groq["requests"][0]["messages"][1]["content"]
    assert "REFERENCE ANSWER" in user_msg and ref in user_msg and "do not require matching phrases" in user_msg
    # absent reference answer: no section at all
    client.post("/v1/llm/evaluate", json=_eval_body(), headers=auth)
    assert "REFERENCE ANSWER" not in mock_groq["requests"][1]["messages"][1]["content"]


def test_fallback_without_concepts_grades_against_reference_answer_terms(client, auth):
    ref = "Use a partition key so related events land in one partition; ordering is per partition only."
    with_ref = client.post("/v1/llm/evaluate", json=_eval_body(question="How do you keep Kafka ordering?", topic="Kafka", expected_concepts=[],
                                                                answer_text="I route events with a partition key so each partition keeps ordering.", reference_answer=ref), headers=auth).json()
    assert with_ref["evaluation_mode"] == "heuristic_fallback"
    assert any("partition" in c for c in with_ref["correct_concepts"])
