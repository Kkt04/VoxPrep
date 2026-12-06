"""Concrete ASR adapters. Real engines are imported lazily so the service starts without them.

Error mapping used by the router:
- EngineNotInstalled -> 503 (pip package missing)
- ValueError         -> 422 (bad adapter config, e.g. Vosk without model_path)
- PermissionError    -> 503 (mock disabled; ALLOW_MOCK_ASR != 1)
- anything else      -> 502 (the engine itself raised)
"""
import importlib.util
import json
import os

import numpy as np

from app.config import get_settings
from app.services.audio.analysis import load_audio
from app.services.speech.base import ASRAdapter


class EngineNotInstalled(RuntimeError):
    pass


def _require(module: str, pip_name: str):
    if importlib.util.find_spec(module) is None:
        raise EngineNotInstalled(f"ASR engine '{module}' is not installed (pip install {pip_name})")


def _mono(audio_path: str) -> tuple[np.ndarray, int]:
    data, sr = load_audio(audio_path)  # SoundFile, librosa fallback for mp3
    return data.mean(axis=1), sr


class FasterWhisperAdapter(ASRAdapter):
    provider = "faster_whisper"
    _cache: dict = {}

    def _transcribe(self, audio_path, language):
        _require("faster_whisper", "faster-whisper")
        from faster_whisper import WhisperModel
        size = self.config.get("model_size", "base")
        key = (size, self.config.get("compute_type", "int8"), self.config.get("device", "cpu"))
        if key not in self._cache:
            self._cache[key] = WhisperModel(size, device=key[2], compute_type=key[1])
        # Decode with SoundFile/librosa and pass a 16 kHz mono float32 array. This avoids
        # faster-whisper's PyAV file decoder, whose API breaks across PyAV versions.
        import librosa
        mono, sr = _mono(audio_path)
        if sr != 16000:
            mono = librosa.resample(mono, orig_sr=sr, target_sr=16000)
        segs, info = self._cache[key].transcribe(
            np.ascontiguousarray(mono, dtype=np.float32), language=language, beam_size=int(self.config.get("beam_size", 5))
        )
        return " ".join(s.text for s in segs), info.language


class VoskAdapter(ASRAdapter):
    """Independent second engine (Kaldi-based), unrelated to Whisper. Needs a local model dir."""
    provider = "vosk"
    _cache: dict = {}

    def _transcribe(self, audio_path, language):
        _require("vosk", "vosk")
        path = self.config.get("model_path")
        if not path:
            raise ValueError("Vosk requires config.model_path (download a model from the Vosk site)")
        if not os.path.isdir(path):
            raise ValueError(f"Vosk model_path '{path}' does not exist on the AI service host")
        from vosk import KaldiRecognizer, Model
        if path not in self._cache:
            self._cache[path] = Model(path)
        mono, sr = _mono(audio_path)
        pcm = (np.clip(mono, -1.0, 1.0) * 32767).astype("<i2")
        rec = KaldiRecognizer(self._cache[path], sr)
        rec.AcceptWaveform(pcm.tobytes())
        return json.loads(rec.FinalResult()).get("text", ""), language


class GroqWhisperAdapter(ASRAdapter):
    """Hosted Whisper on Groq (OpenAI-compatible /audio/transcriptions). Fast enough for turn-by-turn
    conversation. Needs GROQ_API_KEY plus a model id in config.model or GROQ_ASR_MODEL."""
    provider = "groq_whisper"

    def _transcribe(self, audio_path, language):
        import httpx
        from app.services.llm.groq_service import GroqService
        s = get_settings()
        model = self.config.get("model") or s.groq_asr_model
        if not s.groq_api_key or not model:
            raise EngineNotInstalled("Groq Whisper is not configured: set GROQ_API_KEY and GROQ_ASR_MODEL")
        # verbose_json adds segment timestamps and the detected language (same price as "json").
        data = {"model": model, "response_format": "verbose_json", "temperature": "0"}
        if language:
            data["language"] = language
        with open(audio_path, "rb") as fh, httpx.Client(transport=GroqService.default_transport, timeout=60.0) as client:
            r = client.post(
                f"{s.groq_base_url.rstrip('/')}/audio/transcriptions",
                headers={"Authorization": f"Bearer {s.groq_api_key}"},
                data=data,
                files={"file": (os.path.basename(audio_path), fh, "audio/wav")},
            )
        if r.status_code >= 400:
            raise RuntimeError(f"Groq transcription failed (HTTP {r.status_code})")
        body = r.json()
        segments = [
            {"start": round(float(seg.get("start", 0)), 2), "end": round(float(seg.get("end", 0)), 2), "text": str(seg.get("text", "")).strip()}
            for seg in (body.get("segments") or [])
            if isinstance(seg, dict)
        ][:400]
        return str(body.get("text", "")), body.get("language") or language, segments or None


class MockAdapter(ASRAdapter):
    """Deterministic fake used ONLY in tests/demo (ALLOW_MOCK_ASR=1). Never counts as a real model."""
    provider = "mock"

    def _transcribe(self, audio_path, language):
        if self.config.get("fail"):
            raise RuntimeError("mock failure")
        base = self.config.get("transcript_by_file", {}) or {}
        name = os.path.basename(audio_path)
        text = next((v for k, v in base.items() if name.endswith(k)), self.config.get("default_text", ""))
        return text, language


REGISTRY = {"faster_whisper": FasterWhisperAdapter, "vosk": VoskAdapter, "groq_whisper": GroqWhisperAdapter, "mock": MockAdapter}


def provider_availability() -> dict[str, bool]:
    return {
        "faster_whisper": importlib.util.find_spec("faster_whisper") is not None,
        "vosk": importlib.util.find_spec("vosk") is not None,
        "groq_whisper": bool(get_settings().groq_api_key and get_settings().groq_asr_model),
        "mock": get_settings().allow_mock_asr,
    }


def get_adapter(provider: str, config: dict) -> ASRAdapter:
    if provider not in REGISTRY:
        raise ValueError(f"Unknown ASR provider '{provider}'. Available: {sorted(REGISTRY)}")
    if provider == "mock" and not get_settings().allow_mock_asr:
        raise PermissionError("Mock ASR is disabled (set ALLOW_MOCK_ASR=1 for tests/demo only)")
    return REGISTRY[provider](config)
