"""Signal-level audio analysis.

Everything here is a *heuristic* computed from the waveform. Energy thresholds cannot
reliably detect every kind of distortion; `issues` are indicators with a confidence
value, not ground truth. VAD uses WebRTC VAD (py-webrtcvad, 30 ms frames) when the
`webrtcvad` module is installed, gated by the same energy threshold so near-silent frames are never
called speech; otherwise it falls back to a simple frame-energy VAD. `metrics.vad_type` says which ran.
"""
import importlib.util
import os
from dataclasses import dataclass
import numpy as np
import soundfile as sf
import librosa

FRAME_MS, HOP_MS = 25, 10


class AudioError(Exception):
    pass


@dataclass
class Segment:
    kind: str  # speech | silence
    start_s: float
    end_s: float


def load_audio(path: str):
    """Decode to float32 (frames, channels). SoundFile first; librosa/audioread fallback for .mp3 only."""
    try:
        data, sr = sf.read(path, dtype="float32", always_2d=True)
    except Exception as e:  # corrupted / unsupported
        if os.path.splitext(path)[1].lower() != ".mp3":
            raise AudioError(f"Cannot decode audio: {e}") from e
        try:
            y, sr = librosa.load(path, sr=None, mono=False)
        except Exception as e2:
            raise AudioError(f"Cannot decode audio: {e2}") from e2
        y = np.asarray(y, dtype=np.float32)
        data = y[:, None] if y.ndim == 1 else y.T
    if data.size == 0:
        raise AudioError("Audio file contains no samples")
    return np.ascontiguousarray(data, dtype=np.float32), int(sr)


def webrtc_available() -> bool:
    return importlib.util.find_spec("webrtcvad") is not None


def active_vad_type() -> str:
    """Which VAD `vad_segments` will use given env VAD_BACKEND (auto|webrtc|energy) and installed modules."""
    from app.config import get_settings
    backend = get_settings().vad_backend
    if backend == "energy":
        return "energy"
    return "webrtc" if webrtc_available() else "energy"


def _db(x, floor=1e-10):
    return 10 * np.log10(np.maximum(x, floor))


def frame_energy_db(y: np.ndarray, sr: int):
    fl, hop = int(sr * FRAME_MS / 1000), int(sr * HOP_MS / 1000)
    if len(y) < fl:
        return np.array([_db(np.mean(y ** 2))]), hop
    n = 1 + (len(y) - fl) // hop
    idx = np.arange(fl)[None, :] + hop * np.arange(n)[:, None]
    return _db(np.mean(y[idx] ** 2, axis=1)), hop


WEBRTC_RATES = (8000, 16000, 32000, 48000)
WEBRTC_FRAME_S = 0.03


def _webrtc_active(y: np.ndarray, sr: int, thr_db: float, aggressiveness: int):
    """Per-30ms-frame speech decisions from WebRTC VAD, AND-ed with the energy gate. None if not usable."""
    import webrtcvad
    target = sr if sr in WEBRTC_RATES else 16000
    yy = y if target == sr else librosa.resample(y, orig_sr=sr, target_sr=target)
    flen = int(target * WEBRTC_FRAME_S)
    n = len(yy) // flen
    if n == 0:
        return None
    pcm = (np.clip(yy[: n * flen], -1.0, 1.0) * 32767).astype("<i2")
    vad = webrtcvad.Vad(aggressiveness)
    frames = pcm.reshape(n, flen)
    energy_db = _db(np.mean(yy[: n * flen].reshape(n, flen) ** 2, axis=1))
    active = np.array([vad.is_speech(f.tobytes(), target) for f in frames]) & (energy_db > thr_db)
    return active


def vad_segments(y: np.ndarray, sr: int, min_len_s: float = 0.15, vad_type: str | None = None):
    """Return (segments, energy_threshold_db, vad_type)."""
    db, hop = frame_energy_db(y, sr)
    thr = max(db.max() - 35.0, -55.0)
    vad_type = vad_type or active_vad_type()
    active, hop_s = None, hop / sr
    if vad_type == "webrtc":
        from app.config import get_settings
        try:
            active = _webrtc_active(y, sr, thr, get_settings().vad_aggressiveness)
        except Exception:  # never fail analysis because of the optional VAD
            active = None
        if active is not None:
            hop_s = WEBRTC_FRAME_S
    if active is None:
        vad_type = "energy"
        active = db > thr
    dur = len(y) / sr
    segs, start = [], 0
    for i in range(1, len(active) + 1):
        if i == len(active) or active[i] != active[start]:
            # WebRTC frames tile the signal in 30 ms steps; stretch the final segment over the partial tail.
            end = dur if (vad_type == "webrtc" and i == len(active)) else min(i * hop_s, dur)
            segs.append(Segment("speech" if active[start] else "silence", start * hop_s, end))
            start = i
    merged = []  # absorb very short blips into neighbours
    for s in segs:
        if merged and (s.end_s - s.start_s) < min_len_s:
            merged[-1].end_s = s.end_s
        elif merged and merged[-1].kind == s.kind:
            merged[-1].end_s = s.end_s
        else:
            merged.append(s)
    return merged, float(thr), vad_type


def analyze(path: str, long_pause_s: float = 1.5) -> dict:
    data, sr = load_audio(path)
    channels = data.shape[1]
    y = data.mean(axis=1)
    dur = len(y) / sr
    issues = []

    def add(t, sev, s, e, desc):
        issues.append({"type": t, "severity": sev, "start_s": round(s, 3), "end_s": round(e, 3), "description": desc})

    rms = float(np.sqrt(np.mean(y ** 2)))
    peak = float(np.max(np.abs(data)))
    zcr = float(np.mean(librosa.feature.zero_crossing_rate(y, frame_length=2048, hop_length=512)))
    centroid = float(np.mean(librosa.feature.spectral_centroid(y=y, sr=sr))) if dur > 0.05 else 0.0
    rolloff = float(np.mean(librosa.feature.spectral_rolloff(y=y, sr=sr))) if dur > 0.05 else 0.0

    segs, thr, vad_type = vad_segments(y, sr)
    speech = [s for s in segs if s.kind == "speech"]
    speech_dur = sum(s.end_s - s.start_s for s in speech)
    db, hop = frame_energy_db(y, sr)
    snr = None
    if len(db) >= 20:  # percentile heuristic: 90th pct frame power vs 10th pct frame power
        pw = 10 ** (db / 10)
        snr = float(10 * np.log10(max(np.percentile(pw, 90), 1e-12) / max(np.percentile(pw, 10), 1e-12)))

    if sr < 8000:
        add("invalid_sample_rate", "high", 0, dur, f"Sample rate {sr} Hz is below 8 kHz")
    if dur < 0.5:
        add("too_short", "medium", 0, dur, f"Recording is only {dur:.2f}s long")
    if peak < 1e-4 or not speech:
        add("silence", "high", 0, dur, "No speech-level energy detected (recording essentially silent)")
    else:
        sp_rms = float(np.sqrt(np.mean(np.concatenate([y[int(s.start_s * sr):int(s.end_s * sr)] for s in speech]) ** 2)))
        if _db(sp_rms ** 2) < -35:
            add("low_volume", "medium", 0, dur, f"Speech RMS {_db(sp_rms**2):.1f} dBFS is low")
        for s in segs:
            d = s.end_s - s.start_s
            if s.kind == "silence" and d >= long_pause_s:
                where = "leading" if s.start_s == 0 else ("trailing" if s.end_s >= dur - 0.02 else "internal")
                add("long_pause" if where == "internal" else f"{where}_silence", "low", s.start_s, s.end_s,
                    f"{where.capitalize()} silence of {d:.2f}s")
        # abrupt ending: still loud in last 20 ms relative to speech level
        tail = y[-max(int(0.02 * sr), 1):]
        if speech and speech[-1].end_s >= dur - 0.05 and _db(np.mean(tail ** 2)) > _db(sp_rms ** 2) - 12:
            add("abrupt_end", "low", dur - 0.05, dur, "Audio ends while signal is still near speech level (possible truncation)")
        # dropouts: exact digital zeros >= 50 ms inside a speech region
        zero = np.abs(y) < 1e-7
        min_run = int(0.05 * sr)
        i = 0
        while i < len(zero):
            if zero[i]:
                j = i
                while j < len(zero) and zero[j]:
                    j += 1
                t0, t1 = i / sr, j / sr
                if j - i >= min_run and any(s.start_s < t0 and s.end_s >= t0 - 0.06 for s in speech) and any(s.end_s > t1 and s.start_s <= t1 + 0.06 for s in speech):
                    add("dropout", "high", t0, t1, f"{(t1-t0)*1000:.0f} ms of digital silence inside speech")
                i = j
            else:
                i += 1
    clipped = np.abs(data) >= 0.999
    n_clip = int(clipped.sum())
    if n_clip / data.size > 0.0005 and n_clip >= 5:
        first = int(np.argmax(clipped.any(axis=1)))
        add("clipping", "high" if n_clip / data.size > 0.005 else "medium", first / sr, dur,
            f"{n_clip} samples ({100*n_clip/data.size:.3f}%) at full scale")
    if snr is not None and snr < 10:
        add("background_noise", "medium", 0, dur, f"Estimated SNR {snr:.1f} dB (heuristic) is low")

    return {
        "metrics": {
            "duration_s": round(dur, 3), "sample_rate": sr, "channels": channels,
            "rms_dbfs": round(float(_db(rms ** 2)), 2), "peak": round(peak, 4),
            "zero_crossing_rate": round(zcr, 4), "spectral_centroid_hz": round(centroid, 1),
            "spectral_rolloff_hz": round(rolloff, 1),
            "snr_db_heuristic": None if snr is None else round(snr, 2),
            "speech_duration_s": round(speech_dur, 3),
            "speech_ratio": round(speech_dur / dur, 3) if dur else 0.0,
            "vad_threshold_db": round(thr, 1), "vad_type": vad_type,
        },
        "segments": [{"kind": s.kind, "start_s": round(s.start_s, 3), "end_s": round(s.end_s, 3)} for s in segs],
        "issues": issues,
        "note": "Heuristic signal analysis; issues are indicators, not ground truth.",
    }
