"""Real speech, pause, repetition, transcript diff, and waveform analytics."""
import re
from collections import Counter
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
        return [round(p / max_peak, 4) for p in peaks]
    return [0.0 for _ in peaks]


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


def detect_repeated_phrases(transcript: str) -> dict[str, int]:
    """Detect non-trivial 2-word and 3-word phrases repeated >= 2 times."""
    words = re.findall(r"[a-zA-Z0-9']+", (transcript or "").lower())
    if len(words) < 4:
        return {}
    counts: Counter = Counter()
    for n in (2, 3):
        for i in range(len(words) - n + 1):
            phrase = " ".join(words[i : i + n])
            if len(phrase) >= 6:
                counts[phrase] += 1
    return {k: v for k, v in counts.most_common(8) if v >= 2}


def build_vad_aligned_word_timestamps(transcript: str, segments: list[dict], duration_s: float) -> list[dict]:
    """Produce sentence/word playback anchors aligned across detected speech segments."""
    tokens = (transcript or "").strip().split()
    if not tokens:
        return []
    speech_segs = [s for s in segments if s.get("kind") == "speech"]
    if not speech_segs and duration_s > 0:
        speech_segs = [{"start_s": 0.0, "end_s": duration_s}]
    if not speech_segs:
        return []

    total_speech = sum(max(0.05, float(s["end_s"]) - float(s["start_s"])) for s in speech_segs)
    if total_speech <= 0:
        return []

    out: list[dict] = []
    # Distribute words proportionally across active speech segments
    word_idx = 0
    for seg in speech_segs:
        seg_start = float(seg["start_s"])
        seg_len = max(0.05, float(seg["end_s"]) - seg_start)
        share = max(1, round((seg_len / total_speech) * len(tokens)))
        seg_words = tokens[word_idx : word_idx + share]
        if seg is speech_segs[-1]:
            seg_words = tokens[word_idx:]
        if not seg_words:
            continue
        step = seg_len / len(seg_words)
        for j, w in enumerate(seg_words):
            out.append({
                "word": w,
                "start_s": round(seg_start + j * step, 2),
                "end_s": round(seg_start + (j + 1) * step, 2),
                "alignment": "vad_proportional",
            })
        word_idx += len(seg_words)
        if word_idx >= len(tokens):
            break
    return out


def compare_transcripts(reference: str, hypothesis: str) -> dict:
    """Compute missing and repeated words between a verified reference and hypothesis."""
    ref_words = re.findall(r"[a-zA-Z0-9']+", (reference or "").lower())
    hyp_words = re.findall(r"[a-zA-Z0-9']+", (hypothesis or "").lower())
    ref_counts = Counter(ref_words)
    hyp_counts = Counter(hyp_words)
    missing = [w for w, c in ref_counts.items() if hyp_counts[w] < c]
    extra = [w for w, c in hyp_counts.items() if c > ref_counts[w]]
    return {"missing_words": missing[:20], "extra_or_repeated_words": extra[:20]}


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
    silence_duration_s = 0.0
    pause_durations: list[float] = []
    audio_quality_status = "unknown"
    word_timestamps: list[dict] = []

    if audio_path:
        try:
            analysis_result = analyze(audio_path)
            waveform_peaks = compute_waveform_peaks(audio_path)
            metrics = analysis_result.get("metrics", {})
            duration_s = float(metrics.get("duration_s") or 0.0)
            speech_duration_s = float(metrics.get("speech_duration_s") or 0.0)
            silence_duration_s = round(max(0.0, duration_s - speech_duration_s), 3)
            segs = analysis_result.get("segments", [])
            for idx, seg in enumerate(segs):
                if seg.get("kind") == "silence" and 0 < idx < len(segs) - 1:
                    pause_durations.append(float(seg["end_s"]) - float(seg["start_s"]))
            audio_quality_status = derive_audio_quality_status(analysis_result)
            word_timestamps = build_vad_aligned_word_timestamps(transcript, segs, duration_s)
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
    speech_to_silence_ratio = round(speech_duration_s / max(silence_duration_s, 0.05), 2) if analysis_result else None
    repeated_phrases = detect_repeated_phrases(transcript)

    return {
        "word_count": word_count,
        "speaking_rate_wpm": speaking_rate_wpm,
        "speech_duration_s": round(speech_duration_s, 3) if analysis_result else None,
        "silence_duration_s": silence_duration_s if analysis_result else None,
        "speech_to_silence_ratio": speech_to_silence_ratio,
        "filler_count": filler["filler_count"],
        "filler_rate_per_min": filler["filler_rate_per_min"],
        "filler_breakdown": filler["filler_breakdown"],
        "repeated_phrases": repeated_phrases,
        "pause_count": len(pause_durations),
        "avg_pause_s": avg_pause_s,
        "longest_pause_s": longest_pause_s,
        "audio_quality_status": audio_quality_status,
        "audio_analysis": analysis_result,
        "waveform_peaks": waveform_peaks,
        "word_timestamps": word_timestamps,
    }
