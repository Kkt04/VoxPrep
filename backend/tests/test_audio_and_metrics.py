import numpy as np, pytest
from tests.conftest import make_wav
from app.services.audio.analysis import analyze, AudioError
from app.services.evaluation import metrics as M


def _write(tmp_path, kind, name=None):
    p = tmp_path / f"{name or kind}.wav"
    p.write_bytes(make_wav(kind))
    return str(p)


def test_clean_audio_has_no_major_issues(tmp_path):
    r = analyze(_write(tmp_path, "clean"))
    types = {i["type"] for i in r["issues"]}
    assert not types & {"clipping", "silence", "dropout", "background_noise"}
    assert r["metrics"]["sample_rate"] == 16000 and r["metrics"]["channels"] == 1
    assert r["metrics"]["duration_s"] == pytest.approx(3.0, abs=0.01)
    assert r["metrics"]["speech_ratio"] > 0.8


def test_clipping_detected(tmp_path):
    assert "clipping" in {i["type"] for i in analyze(_write(tmp_path, "clip"))["issues"]}


def test_silence_detected(tmp_path):
    assert "silence" in {i["type"] for i in analyze(_write(tmp_path, "silent"))["issues"]}


def test_noise_detected(tmp_path):
    assert "background_noise" in {i["type"] for i in analyze(_write(tmp_path, "noisy"))["issues"]}


def test_dropout_detected(tmp_path):
    iss = [i for i in analyze(_write(tmp_path, "dropout"))["issues"] if i["type"] == "dropout"]
    assert iss and 0.9 < iss[0]["start_s"] < 1.1


def test_corrupted_file_raises(tmp_path):
    p = tmp_path / "bad.wav"; p.write_bytes(b"not audio at all")
    with pytest.raises(AudioError):
        analyze(str(p))


def test_vad_segments_speech_then_silence(tmp_path):
    import soundfile as sf
    sr = 16000
    t = np.arange(sr) / sr
    y = np.concatenate([0.3 * np.sin(2 * np.pi * 200 * t), np.zeros(2 * sr)])
    sf.write(tmp_path / "a.wav", y.astype("float32"), sr)
    r = analyze(str(tmp_path / "a.wav"))
    kinds = [s["kind"] for s in r["segments"]]
    assert kinds[0] == "speech" and "silence" in kinds
    assert any(i["type"] == "trailing_silence" for i in r["issues"])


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
