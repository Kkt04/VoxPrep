"""LLM-as-a-judge evaluation. The provider is MOCKED with httpx.MockTransport: each test scripts what the "LLM"
returns for a given answer, and checks what the service does with it (scoring math, validation, failure handling,
context passed to the model). The live provider is exercised separately (see README: evaluation smoke test)."""
import json

import httpx
import pytest

from app.services.evaluation.judge import RUBRICS, compute_scores
from app.services.llm.groq_service import GroqService

TECH = list(RUBRICS["technical"])
BEHAV = list(RUBRICS["behavioral"])


def judgement(scores: dict, verdict: str, followup=None, **kw) -> dict:
    out = {
        "criteria": {k: {"score": v, "reason": f"{k} reason"} for k, v in scores.items()},
        "verdict": verdict,
        "correct_points": kw.get("correct", []),
        "missing_points": kw.get("missing", []),
        "inaccuracies": kw.get("inaccuracies", []),
        "strengths": ["s"],
        "improvements": ["i"],
        "ideal_answer": "An ideal answer.",
        "meets_expected_concepts": verdict in ("accurate", "excellent"),
        "confidence": 0.8,
        "feedback": "Feedback.",
        "evidence_quotes": kw.get("evidence", []),
        "followup_question": followup,
    }
    return out


@pytest.fixture()
def llm(monkeypatch):
    """Configure a judge provider and route calls to a scripted mock. `responses` maps a substring of the
    candidate answer to the JSON (or raw string / HTTP status) the mock returns."""
    monkeypatch.setenv("EVAL_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.setenv("EVAL_MODEL", "judge-model")
    state = {"responses": {}, "requests": [], "status": None}

    def handler(req):
        body = json.loads(req.content)
        state["requests"].append(body)
        if state["status"]:
            return httpx.Response(state["status"], json={"error": "x"})
        user = body["messages"][1]["content"]
        answer = user.split('CANDIDATE ANSWER:\n"""\n', 1)[1].split('\n"""', 1)[0]
        for key, resp in state["responses"].items():
            if key in answer:
                content = resp if isinstance(resp, str) else json.dumps(resp)
                return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]})

    monkeypatch.setattr(GroqService, "default_transport", httpx.MockTransport(handler))
    return state


def body(answer: str, **kw) -> dict:
    b = {"question": "What is a database index and what does it cost?", "topic": "PostgreSQL", "answer_text": answer,
         "interview_mode": "technical", "difficulty": "intermediate", "expected_concepts": ["B-tree", "write overhead"],
         "allow_followup": False, "prompt": {"version": "v9", "system_prompt": None}}
    b.update(kw)
    return b


CASES = {
    "INCORRECT backup copy": ({"technical_correctness": 1, "relevance": 5, "completeness": 1, "clarity": 6, "practical_understanding": 0}, "incorrect"),
    "PARTIAL faster queries": ({"technical_correctness": 6, "relevance": 8, "completeness": 3, "clarity": 6, "practical_understanding": 1}, "partially_correct"),
    "SHORT b-tree avoids scans": ({"technical_correctness": 8, "relevance": 9, "completeness": 5, "clarity": 7, "practical_understanding": 3}, "correct_incomplete"),
    "DETAILED b-tree O(log n) write cost example": ({"technical_correctness": 9.5, "relevance": 10, "completeness": 9, "clarity": 9, "practical_understanding": 9}, "excellent"),
    "IRRELEVANT hiking teamwork": ({"technical_correctness": 0, "relevance": 0, "completeness": 0, "clarity": 5, "practical_understanding": 0}, "irrelevant"),
}


def test_answers_of_different_quality_get_different_scores(client, auth, llm):
    for answer, (scores, verdict) in CASES.items():
        llm["responses"][answer] = judgement(scores, verdict)
    got = {}
    for answer in CASES:
        r = client.post("/v1/llm/evaluate", json=body(answer), headers=auth)
        assert r.status_code == 200, r.text
        got[answer] = r.json()["overall_score"]
    order = ["IRRELEVANT hiking teamwork", "INCORRECT backup copy", "PARTIAL faster queries", "SHORT b-tree avoids scans",
             "DETAILED b-tree O(log n) write cost example"]
    values = [got[a] for a in order]
    assert values == sorted(values) and len(set(values)) == len(values), got
    assert got["IRRELEVANT hiking teamwork"] <= 20 and got["DETAILED b-tree O(log n) write cost example"] >= 90


def test_scores_are_computed_from_weights_not_trusted_from_llm(client, auth, llm):
    scores = {"technical_correctness": 8, "relevance": 6, "completeness": 4, "clarity": 10, "practical_understanding": 2}
    llm["responses"]["weights"] = judgement(scores, "correct_incomplete")
    j = client.post("/v1/llm/evaluate", json=body("weights check answer"), headers=auth).json()
    expected = 10 * (0.35 * 8 + 0.20 * 6 + 0.20 * 4 + 0.15 * 10 + 0.10 * 2)
    assert j["overall_score"] == round(expected, 1)
    assert j["communication_score"] == 100.0
    assert j["rubric_scores"] == {k: float(v) for k, v in scores.items()}
    d = j["evaluation_details"]
    assert d["rubric_profile"] == "technical" and d["criteria"]["clarity"]["reason"] == "clarity reason"
    assert j["evaluation_mode"] == "llm_judge" and j["model_identifier"] == "groq:judge-model" and j["prompt_version"] == "v9"


def test_verdict_caps_keep_numbers_consistent():
    high = {k: 9 for k in TECH}
    assert compute_scores(high, "technical", "incorrect")["overall_score"] == 35.0
    assert compute_scores(high, "technical", "irrelevant")["overall_score"] == 20.0
    assert compute_scores(high, "technical", "accurate")["overall_score"] == 90.0


def test_empty_answer_is_rejected_not_scored(client, auth, llm):
    r = client.post("/v1/llm/evaluate", json=body("   "), headers=auth)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "empty_answer"
    assert llm["requests"] == []


def test_behavioral_answer_uses_behavioral_rubric(client, auth, llm):
    llm["responses"]["debated GraphQL"] = judgement({k: 8 for k in BEHAV}, "accurate")
    j = client.post("/v1/llm/evaluate", json=body("In my internship we debated GraphQL...", interview_mode="hr",
                                                  question="Tell me about a disagreement."), headers=auth).json()
    assert set(j["rubric_scores"]) == set(BEHAV) and j["evaluation_details"]["rubric_profile"] == "behavioral"
    assert "structure" in llm["requests"][0]["messages"][0]["content"]


def test_followup_is_judged_against_followup_with_parent_context(client, auth, llm):
    llm["responses"]["root page"] = judgement({k: 8 for k in TECH}, "accurate")
    j = client.post("/v1/llm/evaluate", json=body("Start at the root page and descend to a leaf.",
                                                  question="Explain the B-tree lookup process.",
                                                  parent_question="What is a database index?",
                                                  parent_answer="It makes queries faster."), headers=auth).json()
    user = llm["requests"][0]["messages"][1]["content"]
    assert "THIS IS A FOLLOW-UP QUESTION" in user and "Parent question: What is a database index?" in user
    assert "QUESTION: Explain the B-tree lookup process." in user and "It makes queries faster." in user
    assert j["evaluation_details"]["is_followup"] is True


def test_malformed_output_is_repaired_then_accepted(client, auth, llm):
    calls = {"n": 0}
    good = judgement({k: 7 for k in TECH}, "accurate")

    def flaky(req):
        calls["n"] += 1
        content = "not json at all" if calls["n"] == 1 else json.dumps(good)
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    GroqService.default_transport = httpx.MockTransport(flaky)
    r = client.post("/v1/llm/evaluate", json=body("some answer"), headers=auth)
    assert r.status_code == 200 and r.json()["overall_score"] == 70.0 and calls["n"] == 2


def test_wrong_rubric_keys_are_rejected(client, auth, llm, monkeypatch):
    monkeypatch.setenv("EVAL_MAX_RETRIES", "1")
    llm["responses"]["keys"] = judgement({"accuracy": 9, "depth": 9}, "excellent")
    r = client.post("/v1/llm/evaluate", json=body("wrong keys answer"), headers=auth)
    assert r.status_code == 503 and r.json()["detail"]["code"] == "evaluation_unavailable"


def test_provider_outage_returns_503_never_a_default_score(client, auth, llm, monkeypatch):
    monkeypatch.setenv("EVAL_MAX_RETRIES", "1")
    llm["status"] = 500
    r = client.post("/v1/llm/evaluate", json=body("an answer"), headers=auth)
    assert r.status_code == 503 and "overall_score" not in r.text


def test_unconfigured_returns_503(client, auth):
    r = client.post("/v1/llm/evaluate", json=body("an answer"), headers=auth)
    assert r.status_code == 503 and r.json()["detail"]["code"] == "evaluation_unavailable"


def test_fallback_provider_used_when_primary_fails(client, auth, monkeypatch):
    monkeypatch.setenv("EVAL_PROVIDER", "groq")
    monkeypatch.setenv("GROQ_API_KEY", "k1")
    monkeypatch.setenv("EVAL_MODEL", "primary")
    monkeypatch.setenv("EVAL_FALLBACK_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "k2")
    monkeypatch.setenv("EVAL_FALLBACK_MODEL", "fallback-model")
    monkeypatch.setenv("EVAL_MAX_RETRIES", "1")
    seen = []

    def handler(req):
        seen.append(str(req.url))
        if "groq" in str(req.url):
            return httpx.Response(503)
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(judgement({k: 6 for k in TECH}, "partially_correct"))}}]})

    monkeypatch.setattr(GroqService, "default_transport", httpx.MockTransport(handler))
    j = client.post("/v1/llm/evaluate", json=body("an answer"), headers=auth).json()
    assert j["model_identifier"] == "gemini:fallback-model" and j["overall_score"] == 60.0
    assert any("generativelanguage" in u for u in seen)


def test_strict_schema_sent_to_groq_reasoning_models(client, auth, llm, monkeypatch):
    monkeypatch.setenv("EVAL_MODEL", "openai/gpt-oss-120b")
    llm["responses"]["schema"] = judgement({k: 5 for k in TECH}, "partially_correct")
    client.post("/v1/llm/evaluate", json=body("schema answer"), headers=auth)
    fmt = llm["requests"][0]["response_format"]
    assert fmt["type"] == "json_schema" and fmt["json_schema"]["strict"] is True
    assert set(fmt["json_schema"]["schema"]["properties"]["criteria"]["required"]) == set(TECH)


def test_evidence_quotes_must_be_verbatim(client, auth, llm):
    llm["responses"]["verbatim"] = judgement({k: 6 for k in TECH}, "partially_correct",
                                             evidence=["uses a b-tree", "invented quote"])
    j = client.post("/v1/llm/evaluate", json=body("This verbatim answer uses a B-tree."), headers=auth).json()
    assert j["transcript_evidence"] == ["uses a b-tree"]
