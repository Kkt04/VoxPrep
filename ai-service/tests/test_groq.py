"""Ported from backend/tests/test_groq.py. Groq is MOCKED via httpx.MockTransport - no network calls."""
import json

import httpx
import pytest

from app.services.llm.groq_service import GroqService, LLMNotConfigured, LLMUnavailable


def _env(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setenv("GROQ_MODEL", "some-model")


GOOD = {"questions": [{"question": "Explain your RAG eval framework.", "topic": "RAG", "difficulty": "intermediate", "grounded_in": "RAG project"}]}


def _ok(request):
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(GOOD)}}], "usage": {"total_tokens": 10}})


def test_missing_config_gives_clear_error():
    with pytest.raises(LLMNotConfigured, match="not configured"):
        GroqService().generate_questions("r" * 30, "j" * 30, 1, "easy")


def test_model_required_even_with_key(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    assert GroqService.is_configured() is False


def test_valid_structured_output_mocked(monkeypatch):
    _env(monkeypatch)
    qs = GroqService(transport=httpx.MockTransport(_ok)).generate_questions("r" * 30, "j" * 30, 1, "easy")
    assert qs.questions[0].grounded_in == "RAG project"


def test_base_url_honoured_mocked(monkeypatch):
    _env(monkeypatch)
    monkeypatch.setenv("GROQ_BASE_URL", "https://groq.example.test/v9/")
    seen = []
    def h(req):
        seen.append(str(req.url))
        return _ok(req)
    GroqService(transport=httpx.MockTransport(h)).generate_questions("r" * 30, "j" * 30, 1, "easy")
    assert seen == ["https://groq.example.test/v9/chat/completions"]


def test_retry_on_429_then_success_mocked(monkeypatch):
    _env(monkeypatch)
    calls = {"n": 0}
    def h(req):
        calls["n"] += 1
        return httpx.Response(429) if calls["n"] < 3 else _ok(req)
    GroqService(transport=httpx.MockTransport(h)).generate_questions("r" * 30, "j" * 30, 1, "easy")
    assert calls["n"] == 3


def test_invalid_schema_exhausts_retries_mocked(monkeypatch):
    _env(monkeypatch)
    bad = lambda req: httpx.Response(200, json={"choices": [{"message": {"content": '{"nope": 1}'}}]})
    with pytest.raises(LLMUnavailable):
        GroqService(transport=httpx.MockTransport(bad), max_retries=2).generate_questions("r" * 30, "j" * 30, 1, "easy")
