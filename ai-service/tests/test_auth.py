def test_liveness_needs_no_token(client):
    r = client.get("/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


def test_missing_token_401(client):
    assert client.get("/v1/health").status_code == 401
    assert client.post("/v1/text/skills", json={"text": "Python"}).status_code == 401


def test_wrong_token_401(client):
    assert client.get("/v1/health", headers={"X-Service-Token": "nope"}).status_code == 401


def test_unset_token_fails_closed_503(client, auth, monkeypatch):
    monkeypatch.delenv("AI_SERVICE_TOKEN", raising=False)
    r = client.get("/v1/health", headers=auth)
    assert r.status_code == 503 and "AI_SERVICE_TOKEN" in r.json()["detail"]
    assert client.post("/v1/metrics/wer", json={"reference": "a", "hypothesis": "a"}, headers=auth).status_code == 503


def test_health_shape(client, auth):
    r = client.get("/v1/health", headers=auth)
    assert r.status_code == 200
    j = r.json()
    assert j["status"] == "ok" and j["groq_configured"] is False and j["groq_model"] == ""
    assert set(j["asr_providers"]) == {"faster_whisper", "vosk", "groq_whisper", "mock"} and j["asr_providers"]["mock"] is True
    assert j["vad"] in ("webrtc", "energy")
