"""Ported from backend/tests/test_audio_and_metrics.py. The original assertions were written for the energy
VAD on synthetic tones (WebRTC VAD correctly rejects pure tones as non-speech), so they pin VAD_BACKEND=energy."""
import importlib.util
import shutil
import subprocess

import numpy as np
import pytest
import soundfile as sf

from app.services.audio.analysis import AudioError, analyze
from app.services.evaluation import metrics as M
from tests.conftest import make_wav


@pytest.fixture()
def energy_vad(monkeypatch):
    monkeypatch.setenv("VAD_BACKEND", "energy")


def _write(tmp_path, kind, name=None):
    p = tmp_path / f"{name or kind}.wav"
    p.write_bytes(make_wav(kind))
    return str(p)


def test_clean_audio_has_no_major_issues(tmp_path, energy_vad):
    r = analyze(_write(tmp_path, "clean"))
    types = {i["type"] for i in r["issues"]}
    assert not types & {"clipping", "silence", "dropout", "background_noise"}
    assert r["metrics"]["sample_rate"] == 16000 and r["metrics"]["channels"] == 1
    assert r["metrics"]["duration_s"] == pytest.approx(3.0, abs=0.01)
    assert r["metrics"]["speech_ratio"] > 0.8
    assert r["metrics"]["vad_type"] == "energy"


def test_clipping_detected(tmp_path, energy_vad):
    assert "clipping" in {i["type"] for i in analyze(_write(tmp_path, "clip"))["issues"]}


def test_silence_detected(tmp_path, energy_vad):
    assert "silence" in {i["type"] for i in analyze(_write(tmp_path, "silent"))["issues"]}


def test_noise_detected(tmp_path, energy_vad):
    assert "background_noise" in {i["type"] for i in analyze(_write(tmp_path, "noisy"))["issues"]}


def test_dropout_detected(tmp_path, energy_vad):
    iss = [i for i in analyze(_write(tmp_path, "dropout"))["issues"] if i["type"] == "dropout"]
    assert iss and 0.9 < iss[0]["start_s"] < 1.1


def test_corrupted_file_raises(tmp_path):
    p = tmp_path / "bad.wav"
    p.write_bytes(b"not audio at all")
    with pytest.raises(AudioError):
        analyze(str(p))


def test_vad_segments_speech_then_silence(tmp_path, energy_vad):
    sr = 16000
    t = np.arange(sr) / sr
    y = np.concatenate([0.3 * np.sin(2 * np.pi * 200 * t), np.zeros(2 * sr)])
    sf.write(tmp_path / "a.wav", y.astype("float32"), sr)
    r = analyze(str(tmp_path / "a.wav"))
    kinds = [s["kind"] for s in r["segments"]]
    assert kinds[0] == "speech" and "silence" in kinds
    assert any(i["type"] == "trailing_silence" for i in r["issues"])


METRIC_KEYS = {"duration_s", "sample_rate", "channels", "rms_dbfs", "peak", "zero_crossing_rate", "spectral_centroid_hz",
               "spectral_rolloff_hz", "snr_db_heuristic", "speech_duration_s", "speech_ratio", "vad_threshold_db", "vad_type"}

needs_webrtc = pytest.mark.skipif(importlib.util.find_spec("webrtcvad") is None, reason="webrtcvad not installed")


@needs_webrtc
def test_webrtc_vad_active_and_keeps_metric_keys(tmp_path, monkeypatch):
    monkeypatch.setenv("VAD_BACKEND", "auto")
    r = analyze(_write(tmp_path, "clean"))
    assert set(r["metrics"]) == METRIC_KEYS and r["metrics"]["vad_type"] == "webrtc"


@needs_webrtc
def test_webrtc_vad_silence_is_not_speech(tmp_path, monkeypatch):
    monkeypatch.setenv("VAD_BACKEND", "webrtc")
    r = analyze(_write(tmp_path, "silent"))
    assert r["metrics"]["speech_ratio"] == 0.0 and "silence" in {i["type"] for i in r["issues"]}


@needs_webrtc
def test_webrtc_vad_resamples_unsupported_rate(tmp_path, monkeypatch):
    monkeypatch.setenv("VAD_BACKEND", "webrtc")
    p = tmp_path / "x.wav"
    p.write_bytes(make_wav("noisy", sr=22050))
    assert analyze(str(p))["metrics"]["vad_type"] == "webrtc"


@needs_webrtc
@pytest.mark.skipif(not (shutil.which("say") and shutil.which("afconvert")), reason="needs macOS say/afconvert")
def test_webrtc_vad_on_real_tts_speech(tmp_path, monkeypatch):
    monkeypatch.setenv("VAD_BACKEND", "webrtc")
    aiff, wav = tmp_path / "s.aiff", tmp_path / "s.wav"
    subprocess.run(["say", "-o", str(aiff), "An index speeds up reads. However, it slows down writes."], check=True)
    subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", str(aiff), str(wav)], check=True)
    m = analyze(str(wav))["metrics"]
    assert m["vad_type"] == "webrtc" and 0.4 < m["speech_ratio"] < 1.0


def test_wer_cer_known_values():
    assert M.wer("the cat sat", "the cat sat") == 0.0
    assert M.wer("the cat sat", "the dog sat") == pytest.approx(1 / 3)
    assert M.wer("hello world", "") == 1.0
    assert M.cer("abcd", "abxd") == pytest.approx(0.25)
    assert M.wer("Hello, World!", "hello world") == 0.0  # normalization


def test_wer_rejects_empty_reference():
    with pytest.raises(ValueError):
        M.wer("", "anything")


def test_kappa():
    assert M.cohens_kappa(["a", "b", "a", "b"], ["a", "b", "a", "b"]) == pytest.approx(1.0)
    assert M.cohens_kappa(["a", "a", "b", "b"], ["a", "b", "a", "b"]) == pytest.approx(0.0)


def _runs(wers, lat=100.0, failed=None):
    return [{"sample_id": i, "wer": w, "latency_ms": lat, "failed": bool(failed and i in failed)} for i, w in enumerate(wers)]


def test_regression_small_noise_not_flagged():
    base = _runs([0.10, 0.12, 0.11, 0.10, 0.13, 0.12])
    cand = _runs([0.10, 0.13, 0.10, 0.11, 0.12, 0.12])
    assert M.compare_runs(base, cand)["is_regression"] is False


def test_regression_real_degradation_flagged():
    base = _runs([0.10, 0.12, 0.11, 0.10, 0.13, 0.12])
    cand = _runs([0.25, 0.30, 0.27, 0.26, 0.31, 0.28])
    r = M.compare_runs(base, cand)
    assert r["is_regression"] and r["wer"]["ci95"][0] > 0


def test_regression_latency_and_failures():
    base = _runs([0.1] * 6, lat=100)
    cand = _runs([0.1] * 6, lat=200, failed={0, 1})
    r = M.compare_runs(base, cand, min_samples=3)
    assert r["is_regression"] and len(r["alerts"]) >= 2


def test_regression_insufficient_data():
    r = M.compare_runs(_runs([0.1, 0.2]), _runs([0.5, 0.6]))
    assert r["verdict"] == "insufficient_data" and r["is_regression"] is False
