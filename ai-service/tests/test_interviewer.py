"""Conversational interviewer: plan / next turn / report, TTS and Groq Whisper. Groq is MOCKED (httpx.MockTransport)."""
import json

import httpx
import pytest

from app.services.interviewer import engine
from app.services.llm.groq_service import GroqService
from tests.conftest import AUTH, make_wav

RAG_CANDIDATE = {
    "name": "Priya Sharma",
    "target_role": "Backend Engineer",
    "skills": ["React", "Node.js", "PostgreSQL"],
    "projects": [],
    "experience": ["Software Engineering Intern at Acme Corp, built internal APIs in Node.js"],
    "claims": [
        {"claim_type": "project", "title": "RAG document QA system",
         "claim_text": "Built a RAG-based document question-answering system using BM25 retrieval over 20k PDFs",
         "technologies": ["RAG", "BM25", "Python"]},
    ],
    "focus_skills": ["PostgreSQL"],
    "goals": "Become a backend engineer working on search infrastructure",
}


def _plan(itype="mixed", minutes=15, difficulty="intermediate", cand=None):
    return engine.build_plan(cand or RAG_CANDIDATE, {"interview_type": itype, "difficulty": difficulty, "duration_minutes": minutes}, [])


@pytest.fixture()
def groq(monkeypatch):
    """Enable Groq with a programmable mocked transport. Set holder['reply'] to a dict (or callable)."""
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setenv("GROQ_MODEL", "test-model")
    holder = {"reply": None, "requests": []}

    def handler(req: httpx.Request):
        holder["requests"].append(req)
        r = holder["reply"]
        content = r(req) if callable(r) else r
        if isinstance(content, httpx.Response):
            return content
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(content)}}]})

    monkeypatch.setattr(GroqService, "default_transport", httpx.MockTransport(handler))
    return holder


# ------------------------------------------------------------------ plan

def test_heuristic_plan_is_grounded_in_resume():
    p = _plan("project")
    assert p["mode"] == "heuristic" and "Rule-based" in p["note"]
    first = p["topics"][0]
    assert first["source"] == "resume"
    assert "RAG document QA system" in first["opening_question"] and "from your resume" in first["opening_question"]
    assert "BM25" in first["expected_concepts"]
    assert any("Acme Corp" in t["opening_question"] for t in p["topics"])
    assert "Priya" in p["greeting"] and "AI interviewer" in p["greeting"]


def test_heuristic_plan_has_no_background_claims_without_context():
    p = _plan("mixed", cand={"name": "Sam", "target_role": "Data Analyst"})
    assert len(p["topics"]) >= 2
    for t in p["topics"]:
        if t["source"] in {"role", "competency"}:
            assert not engine.G.CLAIMS_BACKGROUND.search(t["opening_question"]), t["opening_question"]


def test_plan_topic_count_follows_duration_and_ids_are_stable():
    assert len(_plan("technical", 5)["topics"]) == 2
    p = _plan("mixed", 30)
    assert 3 <= len(p["topics"]) <= 9
    assert [t["id"] for t in p["topics"]] == [f"t{i + 1}" for i in range(len(p["topics"]))]


@pytest.mark.parametrize("itype", ["technical", "project", "behavioral", "hr", "mixed"])
def test_sparse_profile_still_fills_the_time_budget(itype):
    # Found in a browser run: a technical interview with one focus skill and no resume had 1 topic.
    sparse = {"name": "Priya", "target_role": "Backend Engineer", "focus_skills": ["PostgreSQL"]}
    p = _plan(itype, 10, cand=sparse)
    assert len(p["topics"]) == 3, [t["title"] for t in p["topics"]]
    qs = [t["opening_question"] for t in p["topics"]]
    assert len(set(qs)) == len(qs)
    for t in p["topics"]:
        if t["source"] in {"role", "competency"}:
            assert not engine.G.CLAIMS_BACKGROUND.search(t["opening_question"])


def test_focus_skill_drives_technical_topic():
    p = _plan("technical")
    assert p["topics"][0]["title"] == "PostgreSQL" and p["topics"][0]["source"] == "focus"


def test_llm_plan_drops_invented_background(groq):
    groq["reply"] = {"topics": [
        {"title": "RAG", "kind": "project", "grounded_in": "RAG document QA system BM25", "source": "resume",
         "opening_question": "I noticed you built a RAG document QA system. Why BM25 instead of a vector database?", "expected_concepts": ["BM25"]},
        {"title": "Blockchain", "kind": "project", "grounded_in": "Blockchain wallet at Google", "source": "resume",
         "opening_question": "Tell me about the blockchain wallet you built at Google.", "expected_concepts": []},
        {"title": "Invented", "kind": "technical", "grounded_in": "general", "source": "role",
         "opening_question": "I noticed you led a team of 40 engineers. How did that go?", "expected_concepts": []},
        {"title": "Indexes", "kind": "technical", "grounded_in": "PostgreSQL", "source": "focus",
         "opening_question": "How do PostgreSQL indexes speed up queries, and when can they hurt?", "expected_concepts": ["b-tree"]},
    ]}
    p = _plan("technical")
    assert p["mode"] == "groq"
    qs = [t["opening_question"] for t in p["topics"]]
    assert qs[0].startswith("I noticed you built a RAG")
    assert not any("40 engineers" in q for q in qs)           # background claim without grounding -> dropped
    # Grounding not in the context -> relabelled "role"; and since its question asserts an employer fact it cannot back up, dropped.
    assert not any("Google" in q for q in qs)
    assert any(t["title"] == "Indexes" and t["source"] == "focus" for t in p["topics"])


def test_llm_plan_failure_falls_back(groq):
    groq["reply"] = httpx.Response(500)
    p = _plan("project")
    assert p["mode"] == "heuristic" and "unavailable" in p["note"]


# ------------------------------------------------------------------ next turn

def _next(**kw):
    p = _plan("project")
    body = {
        "target_role": "Backend Engineer", "interview_type": "project", "topics": p["topics"], "closing": p["closing"],
        "history": [{"role": "interviewer", "text": p["topics"][0]["opening_question"], "kind": "question"}],
        "current_topic_index": 0, "followups_on_topic": 0, "difficulty_level": 2,
        "current_question": p["topics"][0]["opening_question"], "candidate_answer": "", "elapsed_s": 60, "duration_minutes": 15,
    }
    body.update(kw)
    return engine.next_turn(body), p


ANSWER = ("Sure. The pipeline splits each PDF into passages, indexes them with BM25 in Elasticsearch, and the top passages "
          "go into the prompt for the LLM. I chose BM25 because our documents are full of exact part numbers. "
          "My role was building the ingestion service and the API.")


def test_followup_builds_on_what_candidate_said():
    out, _ = _next(candidate_answer=ANSWER)
    assert out["action"] == "follow_up"
    assert out["followups_on_topic"] == 1
    assert "Elasticsearch" in out["utterance"] or "LLM" in out["utterance"] or "BM25" in out["utterance"]
    assert out["analysis"]["covered_concepts"]  # BM25 / RAG / your role ...
    for q in out["analysis"]["evidence_quotes"]:
        assert q.lower() in ANSWER.lower()
    assert "score" not in out["utterance"].lower()


def test_followup_budget_moves_to_next_topic():
    out, p = _next(candidate_answer=ANSWER, followups_on_topic=2)
    assert out["action"] == "next_topic" and out["next_topic_index"] == 1 and out["followups_on_topic"] == 0
    assert p["topics"][1]["opening_question"].split()[0] in out["utterance"] or "Acme" in out["utterance"]


def test_repeat_request_repeats_question_without_analysis():
    out, p = _next(candidate_answer="Sorry, could you repeat the question?")
    assert out["action"] == "repeat" and out["analysis"] is None
    assert p["topics"][0]["opening_question"] in out["utterance"]


def test_silence_clarifies_then_moves_on():
    out, _ = _next(candidate_answer="")
    assert out["action"] == "clarify"
    out2, _ = _next(candidate_answer="", consecutive_empty=1)
    assert out2["action"] == "next_topic"


def test_skip_moves_on_supportively():
    out, _ = _next(candidate_answer="I don't know.")
    assert out["action"] == "next_topic" and out["analysis"]["skipped"] is True
    assert out["difficulty_level"] == 1


def test_time_up_closes():
    out, p = _next(candidate_answer=ANSWER, elapsed_s=15 * 60)
    assert out["action"] == "close" and p["closing"] in out["utterance"]


def test_last_topic_closes():
    p = _plan("project")
    out, _ = _next(candidate_answer=ANSWER, current_topic_index=len(p["topics"]) - 1, followups_on_topic=5)
    assert out["action"] == "close"


def test_llm_turn_guards(groq):
    # First reply: plan (needs >= 2 valid topics); later replies: turn analysis
    plan_reply = {"topics": [
        {"title": "RAG", "kind": "project", "grounded_in": "RAG document QA system", "source": "resume",
         "opening_question": "Can you walk me through the architecture of your RAG document QA system?", "expected_concepts": ["BM25", "chunking"]},
        {"title": "SQL", "kind": "technical", "grounded_in": "PostgreSQL", "source": "focus",
         "opening_question": "How would you find slow queries in PostgreSQL?", "expected_concepts": ["EXPLAIN"]},
    ]}
    turn_reply = {
        "analysis": {"relevance": 8, "depth": 5, "clarity": 7, "problem_solving": 6,
                     "covered_concepts": ["BM25"], "missing_concepts": ["BM25", "evaluation"],
                     "evidence_quotes": ["I chose BM25 because our documents are full of exact part numbers", "I used a vector DB"],
                     "note": "ok"},
        "wants_follow_up": True,
        "follow_up_question": "How did you evaluate retrieval quality for those part-number queries?",
        "acknowledgment": "Great answer, that's correct!",
        "next_question": "",
    }
    groq["reply"] = lambda req: plan_reply if "topics_needed" in req.content.decode() else turn_reply
    p = engine.build_plan(RAG_CANDIDATE, {"interview_type": "project", "difficulty": "intermediate", "duration_minutes": 10}, [])
    body = {"topics": p["topics"], "closing": p["closing"], "current_topic_index": 0, "followups_on_topic": 0,
            "difficulty_level": 2, "current_question": p["topics"][0]["opening_question"], "candidate_answer": ANSWER,
            "history": [], "elapsed_s": 30, "duration_minutes": 10}
    out = engine.next_turn(body)
    assert out["mode"] == "groq" and out["action"] == "follow_up"
    assert out["utterance"].startswith(ACK := out["utterance"].split(" How")[0])  # ack + question
    assert "great answer" not in out["utterance"].lower() and "correct" not in out["utterance"].lower()
    assert "evaluate retrieval quality" in out["utterance"]
    assert out["analysis"]["evidence_quotes"] == ["I chose BM25 because our documents are full of exact part numbers"]
    assert "BM25" not in out["analysis"]["missing_concepts"] and "evaluation" in out["analysis"]["missing_concepts"]
    assert ACK


def test_llm_followup_repeating_earlier_question_is_replaced(groq):
    q0 = "How did you evaluate retrieval quality for those part-number queries?"
    groq["reply"] = {"analysis": {"relevance": 6, "depth": 4, "clarity": 6, "problem_solving": 5},
                     "wants_follow_up": True, "follow_up_question": q0, "acknowledgment": "Okay.", "next_question": ""}
    out, _ = _next(candidate_answer=ANSWER, history=[{"role": "interviewer", "text": q0, "kind": "followup"}])
    assert out["action"] == "follow_up" and q0 not in out["utterance"]


# ------------------------------------------------------------------ report

def test_report_scores_from_analyses_and_verified_evidence():
    ex = [
        {"question": "Q1", "topic": "RAG", "kind": "project", "answer": ANSWER,
         "analysis": {"relevance": 8, "depth": 7, "clarity": 7, "problem_solving": 6, "covered_concepts": ["BM25"],
                      "missing_concepts": ["BM25", "evaluation"], "evidence_quotes": ["I chose BM25 because", "made up quote here"]},
         "delivery": {"wpm": 140, "filler_count": 2, "duration_s": 60}},
        {"question": "Q2", "topic": "SQL", "kind": "technical", "answer": "I'd use EXPLAIN ANALYZE to look at the plan.",
         "analysis": {"relevance": 7, "depth": 4, "clarity": 8, "problem_solving": 4, "missing_concepts": ["indexes"]},
         "delivery": {"wpm": 120, "filler_count": 0, "duration_s": 20}},
        {"question": "Q3", "topic": "Teamwork", "kind": "behavioral", "answer": "", "analysis": None},
    ]
    r = engine.build_report({"target_role": "Backend Engineer", "interview_type": "mixed", "exchanges": ex})
    assert r["answered"] == 2 and r["asked"] == 3
    assert r["technical_score"] == round((7 + 4) / 2 * 10)
    assert 0 <= r["overall_score"] <= 100
    assert r["question_feedback"][0]["evidence"] == ["I chose BM25 because"]
    assert "BM25" not in r["question_feedback"][0]["missing"]
    assert r["question_feedback"][2]["score"] is None
    assert r["delivery"]["avg_wpm"] == 130 and "confidence" in r["delivery"]["note"]
    assert "evaluation" in r["missing_concepts"]


def test_report_without_answers_has_no_scores():
    r = engine.build_report({"exchanges": [{"question": "Q", "answer": ""}]})
    assert r["overall_score"] is None and r["question_feedback"] == []


# ------------------------------------------------------------------ HTTP endpoints, TTS, Groq Whisper

def test_interviewer_endpoints_require_token(client):
    assert client.post("/v1/interviewer/plan", json={"candidate": {}}).status_code == 401


def test_interviewer_endpoints_roundtrip(client, auth):
    p = client.post("/v1/interviewer/plan", json={"candidate": RAG_CANDIDATE, "config": {"interview_type": "project", "duration_minutes": 10}}, headers=auth)
    assert p.status_code == 200, p.text
    plan = p.json()
    n = client.post("/v1/interviewer/next", headers=auth, json={
        "topics": plan["topics"], "closing": plan["closing"], "current_question": plan["topics"][0]["opening_question"],
        "candidate_answer": ANSWER, "elapsed_s": 30, "duration_minutes": 10})
    assert n.status_code == 200 and n.json()["action"] in {"follow_up", "next_topic"}
    bad = client.post("/v1/interviewer/plan", json={"candidate": {}, "config": {"interview_type": "nope"}}, headers=auth)
    assert bad.status_code == 422
    rep = client.post("/v1/interviewer/report", headers=auth, json={"exchanges": [{"question": "Q", "answer": ANSWER, "analysis": n.json()["analysis"]}]})
    assert rep.status_code == 200 and rep.json()["overall_score"] is not None


def test_tts_not_configured_is_503(client, auth):
    r = client.post("/v1/tts/synthesize", json={"text": "Hello"}, headers=auth)
    assert r.status_code == 503 and "GROQ_TTS_MODEL" in r.json()["detail"]
    assert client.get("/v1/health", headers=auth).json()["tts_configured"] is False


def test_tts_configured_returns_audio(client, auth, monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setenv("GROQ_TTS_MODEL", "tts-model")
    monkeypatch.setenv("GROQ_TTS_VOICE", "voice-a")
    wav = make_wav(dur=0.5)
    seen = {}

    def h(req):
        seen.update(json.loads(req.content))
        seen["url"] = str(req.url)
        return httpx.Response(200, content=wav, headers={"content-type": "audio/wav"})

    monkeypatch.setattr(GroqService, "default_transport", httpx.MockTransport(h))
    r = client.post("/v1/tts/synthesize", json={"text": "Tell me about your project."}, headers=auth)
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav" and r.content == wav
    assert seen["model"] == "tts-model" and seen["voice"] == "voice-a" and seen["url"].endswith("/audio/speech")


def test_groq_whisper_transcribes(client, auth, monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setenv("GROQ_ASR_MODEL", "whisper-test")
    seen = {}

    def h(req):
        seen["url"] = str(req.url)
        seen["body"] = req.content
        return httpx.Response(200, json={"text": " I used BM25 for retrieval. ", "language": "en",
                                         "segments": [{"start": 0.0, "end": 1.84, "text": " I used BM25 for retrieval."}]})

    monkeypatch.setattr(GroqService, "default_transport", httpx.MockTransport(h))
    r = client.post("/v1/asr/transcribe", headers=auth, files={"file": ("a.wav", make_wav(), "audio/wav")},
                    data={"provider": "groq_whisper", "config": "{}"})
    assert r.status_code == 200, r.text
    assert r.json()["text"] == "I used BM25 for retrieval." and r.json()["provider"] == "groq_whisper"
    assert seen["url"].endswith("/audio/transcriptions") and b"whisper-test" in seen["body"] and b"verbose_json" in seen["body"]
    assert r.json()["segments"] == [{"start": 0.0, "end": 1.84, "text": "I used BM25 for retrieval."}] and r.json()["language"] == "en"
    assert client.get("/v1/health", headers=auth).json()["asr_providers"]["groq_whisper"] is True


def test_groq_whisper_unconfigured_is_503(client, auth):
    r = client.post("/v1/asr/transcribe", headers=auth, files={"file": ("a.wav", make_wav(), "audio/wav")},
                    data={"provider": "groq_whisper", "config": "{}"})
    assert r.status_code == 503
