"""Happy-path and error-path tests for every non-LLM endpoint, using synthetic WAVs."""
import io
import json
import os
import shutil
import subprocess

import pytest
from pypdf import PdfWriter

from tests.conftest import make_wav


def _f(data, name="a.wav"):
    return {"file": (name, data, "application/octet-stream")}


def test_inspect_happy(client, auth):
    r = client.post("/v1/audio/inspect", files=_f(make_wav("clean")), headers=auth)
    assert r.status_code == 200
    assert r.json() == {"duration_s": 3.0, "sample_rate": 16000, "channels": 1}


def test_inspect_flac(client, auth, tmp_path):
    import soundfile as sf, numpy as np
    p = tmp_path / "x.flac"
    sf.write(p, (0.1 * np.ones(8000)).astype("float32"), 8000, format="FLAC")
    r = client.post("/v1/audio/inspect", files=_f(p.read_bytes(), "x.flac"), headers=auth)
    assert r.status_code == 200 and r.json()["duration_s"] == 1.0


@pytest.mark.parametrize("path", ["/v1/audio/inspect", "/v1/audio/analyze", "/v1/audio/waveform"])
def test_corrupt_audio_422(client, auth, path):
    r = client.post(path, files=_f(b"not audio at all"), headers=auth)
    assert r.status_code == 422 and "detail" in r.json()


def test_empty_and_zero_length_audio_422(client, auth):
    import soundfile as sf, numpy as np
    assert client.post("/v1/audio/inspect", files=_f(b""), headers=auth).status_code == 422
    buf = io.BytesIO()
    sf.write(buf, np.zeros(0, dtype="float32"), 16000, format="WAV")
    assert client.post("/v1/audio/inspect", files=_f(buf.getvalue()), headers=auth).status_code == 422


@pytest.mark.parametrize("path", ["/v1/audio/inspect", "/v1/audio/analyze", "/v1/audio/waveform", "/v1/speech/analyze"])
def test_bad_extension_415(client, auth, path):
    assert client.post(path, files=_f(make_wav(), "a.ogg"), headers=auth).status_code == 415


def test_upload_too_large_413(client, auth, monkeypatch):
    monkeypatch.setenv("MAX_UPLOAD_MB", "0")
    assert client.post("/v1/audio/inspect", files=_f(make_wav()), headers=auth).status_code == 413


def test_temp_files_are_deleted(client, auth, monkeypatch, tmp_path):
    import tempfile
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    client.post("/v1/audio/analyze", files=_f(make_wav()), headers=auth)
    client.post("/v1/audio/analyze", files=_f(b"junk"), headers=auth)
    assert list(tmp_path.iterdir()) == []


def test_analyze_happy(client, auth):
    r = client.post("/v1/audio/analyze", files=_f(make_wav("clip")), headers=auth)
    assert r.status_code == 200
    j = r.json()
    assert set(j) == {"metrics", "segments", "issues", "note"}
    assert j["metrics"]["vad_type"] in ("webrtc", "energy")
    assert "clipping" in {i["type"] for i in j["issues"]}
    assert all(set(s) == {"kind", "start_s", "end_s"} for s in j["segments"])


def test_waveform_happy(client, auth):
    r = client.post("/v1/audio/waveform?num_peaks=50", files=_f(make_wav()), headers=auth)
    peaks = r.json()["peaks"]
    assert r.status_code == 200 and len(peaks) == 50 and max(peaks) == 1.0 and min(peaks) >= 0


SPEECH_KEYS = {"word_count", "speaking_rate_wpm", "speech_duration_s", "silence_duration_s", "speech_to_silence_ratio",
               "filler_count", "filler_rate_per_min", "filler_breakdown", "repeated_phrases", "pause_count", "avg_pause_s",
               "longest_pause_s", "audio_quality_status", "audio_analysis", "waveform_peaks", "word_timestamps"}


def test_speech_analyze_with_audio(client, auth):
    r = client.post("/v1/speech/analyze", files=_f(make_wav()), data={"transcript": "um so like the index um helps reads"}, headers=auth)
    j = r.json()
    assert r.status_code == 200 and set(j) == SPEECH_KEYS
    assert j["filler_breakdown"]["um"] == 2 and j["audio_analysis"]["metrics"]["sample_rate"] == 16000
    assert j["word_timestamps"] and j["word_timestamps"][0]["alignment"] == "vad_proportional"


def test_speech_analyze_transcript_only(client, auth):
    r = client.post("/v1/speech/analyze", data={"transcript": "hello there world"}, headers=auth)
    j = r.json()
    assert r.status_code == 200 and j["word_count"] == 3 and j["audio_analysis"] is None and j["audio_quality_status"] == "unknown"


def test_asr_mock_happy(client, auth):
    cfg = {"transcript_by_file": {"q1.wav": "hello world"}, "default_text": "x"}
    r = client.post("/v1/asr/transcribe", files=_f(make_wav(), "q1.wav"), data={"provider": "mock", "config": json.dumps(cfg), "language": "en"}, headers=auth)
    assert r.status_code == 200
    j = r.json()
    assert j["text"] == "hello world" and j["provider"] == "mock" and j["language"] == "en" and j["latency_ms"] >= 0


def test_asr_mock_disabled_unless_allowed(client, auth, monkeypatch):
    monkeypatch.setenv("ALLOW_MOCK_ASR", "0")
    r = client.post("/v1/asr/transcribe", files=_f(make_wav()), data={"provider": "mock"}, headers=auth)
    assert r.status_code == 503 and "ALLOW_MOCK_ASR" in r.json()["detail"]
    assert client.get("/v1/health", headers=auth).json()["asr_providers"]["mock"] is False


def test_asr_engine_failure_502_and_bad_input(client, auth):
    r = client.post("/v1/asr/transcribe", files=_f(make_wav()), data={"provider": "mock", "config": '{"fail": true}'}, headers=auth)
    assert r.status_code == 502
    assert client.post("/v1/asr/transcribe", files=_f(make_wav()), data={"provider": "nope"}, headers=auth).status_code == 422
    assert client.post("/v1/asr/transcribe", files=_f(make_wav()), data={"provider": "mock", "config": "{bad"}, headers=auth).status_code == 422
    assert client.post("/v1/asr/transcribe", files=_f(b"junk"), data={"provider": "mock"}, headers=auth).status_code == 422


def test_asr_vosk_without_model_path_422(client, auth):
    r = client.post("/v1/asr/transcribe", files=_f(make_wav()), data={"provider": "vosk", "config": "{}"}, headers=auth)
    assert r.status_code in (422, 503)  # 503 only if vosk is not installed


def test_wer_endpoint(client, auth):
    r = client.post("/v1/metrics/wer", json={"reference": "the cat sat", "hypothesis": "the dog sat sat"}, headers=auth)
    j = r.json()
    assert r.status_code == 200 and j["wer"] == pytest.approx(2 / 3, abs=1e-3)
    assert j["transcript_diff"] == {"missing_words": ["cat"], "extra_or_repeated_words": ["dog", "sat"]}
    assert client.post("/v1/metrics/wer", json={"reference": "", "hypothesis": "x"}, headers=auth).status_code == 422


def test_kappa_endpoint(client, auth):
    assert client.post("/v1/metrics/kappa", json={"a": ["x", "y"], "b": ["x", "y"]}, headers=auth).json() == {"kappa": 1.0}
    assert client.post("/v1/metrics/kappa", json={"a": ["x"], "b": ["x"]}, headers=auth).json() == {"kappa": None}
    assert client.post("/v1/metrics/kappa", json={"a": [], "b": []}, headers=auth).status_code == 422


def test_compare_runs_endpoint(client, auth):
    base = [{"sample_id": i, "wer": 0.1, "cer": 0.05, "latency_ms": 100, "failed": False} for i in range(6)]
    cand = [{"sample_id": i, "wer": 0.3, "cer": 0.1, "latency_ms": 100, "failed": False} for i in range(6)]
    j = client.post("/v1/metrics/compare-runs", json={"base": base, "cand": cand, "wer_threshold": 0.02}, headers=auth).json()
    assert j["is_regression"] and j["verdict"] == "regression" and j["n_common"] == 6 and j["wer"]["threshold"] == 0.02


RESUME = """Jane Doe
Experience
Built FastAPI services backed by PostgreSQL, reduced p95 latency by 40%
Projects
Realtime ASR pipeline with Whisper and Docker serving 2k users
Education
B.Tech Computer Science, Example University
"""


def test_resume_txt(client, auth):
    r = client.post("/v1/text/resume", files=_f(RESUME.encode(), "cv.txt"), headers=auth)
    j = r.json()
    assert r.status_code == 200
    assert {"FastAPI", "PostgreSQL", "Whisper", "Docker"} <= set(j["skills"])
    assert j["projects"] and j["experience"] and j["education"]
    c = j["claims"][0]
    assert set(c) == {"claim_type", "title", "claim_text", "technologies", "quantified_impact"} and c["quantified_impact"] == "40%"


def test_resume_pdf_and_errors(client, auth):
    w = PdfWriter()
    w.add_blank_page(width=200, height=200)
    buf = io.BytesIO()
    w.write(buf)
    assert client.post("/v1/text/resume", files=_f(buf.getvalue(), "cv.pdf"), headers=auth).status_code == 422  # no text
    assert client.post("/v1/text/resume", files=_f(b"%PDF-garbage", "cv.pdf"), headers=auth).status_code == 422
    assert client.post("/v1/text/resume", files=_f(b"x", "cv.docx"), headers=auth).status_code == 422  # not a real .docx
    assert client.post("/v1/text/resume", files=_f(b"x", "cv.rtf"), headers=auth).status_code == 415


def test_skills_endpoint(client, auth):
    assert client.post("/v1/text/skills", json={"text": "React + Node.js, some C++"}, headers=auth).json() == {"skills": ["C++", "React", "Node.js"]}


@pytest.mark.live
@pytest.mark.skipif(os.getenv("RUN_LIVE_ASR") != "1", reason="set RUN_LIVE_ASR=1 to run real faster-whisper")
@pytest.mark.skipif(not (shutil.which("say") and shutil.which("afconvert")), reason="needs macOS say/afconvert")
def test_live_faster_whisper_tiny(client, auth, tmp_path, monkeypatch):
    """REAL engine: faster-whisper tiny.en on a macOS TTS clip (downloads the model into a temp HF_HOME)."""
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf"))
    aiff, wav = tmp_path / "x.aiff", tmp_path / "x.wav"
    subprocess.run(["say", "-o", str(aiff), "The quick brown fox jumps over the lazy dog."], check=True)
    subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", str(aiff), str(wav)], check=True)
    cfg = {"model_size": "tiny.en", "compute_type": "int8", "beam_size": 1}
    r = client.post("/v1/asr/transcribe", files=_f(wav.read_bytes(), "x.wav"),
                    data={"provider": "faster_whisper", "config": json.dumps(cfg), "language": "en"}, headers=auth)
    assert r.status_code == 200, r.text
    text = r.json()["text"].lower()
    assert "fox" in text and "lazy" in text
