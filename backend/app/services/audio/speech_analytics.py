"""Real speech and waveform analytics computed from decoded audio and transcripts."""
import re
import numpy as np
from app.services.audio.analysis import AudioError, analyze, load_audio

FILLER_PATTERNS = [
    ("um", r"\bum+\b"),
    ("uh", r"\buh+\b"),
    ("like", r"\blike\b"),
    ("you know", r"\byou know\b"),
    ("actually", r"\bactually\b"),
    ("basically", r"\bbasically\b"),
    ("literally", r"\bliterally\b"),
    ("sort of", r"\bsort of\b"),
    ("kind of", r"\bkind of\b"),
    ("i mean", r"\bi mean\b"),
]


def compute_waveform_peaks(path: str, num_peaks: int = 120) -> list[float]:
    """Compute a normalized downsampled peak envelope for waveform visualization."""
    data, _ = load_audio(path)
    mono = np.abs(data.mean(axis=1))
    if mono.size == 0:
        return []
    n = min(num_peaks, mono.size)
    chunks = np.array_split(mono, n)
    peaks = [float(np.max(c)) if c.size else 0.0 for c in chunks]
    max_peak = max(peaks) if peaks else 0.0
    if max_peak > 0:
        peaks = [round(p / max_peak, 4) for p in peaks]
    else:
        peaks = [0.0 for _ in peaks]
    return peaks


def extract_filler_metrics(transcript: str, duration_s: float) -> dict:
    text = (transcript or "").lower()
    words = re.findall(r"[a-zA-Z0-9']+", text)
    breakdown: dict[str, int] = {}
    total = 0
    for label, pattern in FILLER_PATTERNS:
        hits = len(re.findall(pattern, text))
        if hits > 0:
            breakdown[label] = hits
            total += hits
    rate_per_min = round((total / (duration_s / 60.0)), 2) if duration_s > 1.0 else 0.0
    return {
        "word_count": len(words),
        "filler_count": total,
        "filler_rate_per_min": rate_per_min,
        "filler_breakdown": breakdown,
    }


def derive_audio_quality_status(analysis_result: dict) -> str:
    issues = analysis_result.get("issues", [])
    severities = {i.get("severity") for i in issues}
    if "high" in severities:
        return "poor"
    if "medium" in severities:
        return "fair"
    return "good"


def analyze_speech(audio_path: str | None, transcript: str) -> dict:
    """Run signal-level audio analysis + transcript speech analytics."""
    analysis_result = None
    waveform_peaks: list[float] = []
    duration_s = 0.0
    speech_duration_s = 0.0
    pause_durations: list[float] = []
    audio_quality_status = "unknown"

    if audio_path:
        try:
            analysis_result = analyze(audio_path)
            waveform_peaks = compute_waveform_peaks(audio_path)
            metrics = analysis_result.get("metrics", {})
            duration_s = float(metrics.get("duration_s") or 0.0)
            speech_duration_s = float(metrics.get("speech_duration_s") or 0.0)
            segs = analysis_result.get("segments", [])
            for idx, seg in enumerate(segs):
                if seg.get("kind") == "silence" and 0 < idx < len(segs) - 1:
                    pause_durations.append(float(seg["end_s"]) - float(seg["start_s"]))
            audio_quality_status = derive_audio_quality_status(analysis_result)
        except AudioError:
            analysis_result = None

    filler = extract_filler_metrics(transcript, speech_duration_s or duration_s)
    word_count = filler["word_count"]
    speaking_rate_wpm = None
    effective_dur = speech_duration_s if speech_duration_s > 0.5 else duration_s
    if word_count > 0 and effective_dur > 0.5:
        speaking_rate_wpm = round((word_count / effective_dur) * 60.0, 1)

    avg_pause_s = round(sum(pause_durations) / len(pause_durations), 3) if pause_durations else (0.0 if analysis_result else None)
    longest_pause_s = round(max(pause_durations), 3) if pause_durations else (0.0 if analysis_result else None)

    return {
        "word_count": word_count,
        "speaking_rate_wpm": speaking_rate_wpm,
        "filler_count": filler["filler_count"],
        "filler_rate_per_min": filler["filler_rate_per_min"],
        "filler_breakdown": filler["filler_breakdown"],
        "pause_count": len(pause_durations),
        "avg_pause_s": avg_pause_s,
        "longest_pause_s": longest_pause_s,
        "audio_quality_status": audio_quality_status,
        "audio_analysis": analysis_result,
        "waveform_peaks": waveform_peaks,
    }
