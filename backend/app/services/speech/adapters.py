"""Concrete ASR adapters. Real engines are imported lazily so the app starts without them.

NOTE: faster_whisper and vosk adapters are written against the libraries' public APIs but were
NOT executed in the build sandbox (model downloads were blocked). See docs/CHECKLIST.md.
"""
import json, wave
from app.core.config import get_settings
from app.services.speech.base import ASRAdapter


class FasterWhisperAdapter(ASRAdapter):
    provider = "faster_whisper"
    _cache: dict = {}

    def _transcribe(self, audio_path, language):
        from faster_whisper import WhisperModel  # pip install faster-whisper
        size = self.config.get("model_size", "base")
        key = (size, self.config.get("compute_type", "int8"))
        if key not in self._cache:
            self._cache[key] = WhisperModel(size, device=self.config.get("device", "cpu"), compute_type=key[1])
        # Decode with SoundFile/librosa and pass a 16 kHz mono float32 array. This avoids
        # faster-whisper's PyAV file decoder, whose API breaks across PyAV versions.
        import librosa
        import numpy as np
        import soundfile as sf
        data, sr = sf.read(audio_path, dtype="float32", always_2d=True)
        mono = data.mean(axis=1)
        if sr != 16000:
            mono = librosa.resample(mono, orig_sr=sr, target_sr=16000)
        segs, info = self._cache[key].transcribe(
            np.ascontiguousarray(mono, dtype=np.float32), language=language, beam_size=self.config.get("beam_size", 5)
        )
        return " ".join(s.text for s in segs), info.language


class VoskAdapter(ASRAdapter):
    """Independent second engine (Kaldi-based), unrelated to Whisper. Needs a local model dir."""
    provider = "vosk"
    _cache: dict = {}

    def _transcribe(self, audio_path, language):
        from vosk import Model, KaldiRecognizer  # pip install vosk
        import soundfile as sf, numpy as np
        path = self.config.get("model_path")
        if not path:
            raise RuntimeError("Vosk requires config.model_path (download a model from the Vosk site)")
        if path not in self._cache:
            self._cache[path] = Model(path)
        data, sr = sf.read(audio_path, dtype="int16", always_2d=True)
        mono = data.mean(axis=1).astype(np.int16)
        rec = KaldiRecognizer(self._cache[path], sr)
        rec.AcceptWaveform(mono.tobytes())
        return json.loads(rec.FinalResult()).get("text", ""), language


class MockAdapter(ASRAdapter):
    """Deterministic fake used ONLY in tests/demo (ALLOW_MOCK_ASR=1). Never counts as a real model."""
    provider = "mock"

    def _transcribe(self, audio_path, language):
        if self.config.get("fail"):
            raise RuntimeError("mock failure")
        base = self.config.get("transcript_by_file", {})
        import os
        name = os.path.basename(audio_path)
        text = next((v for k, v in base.items() if name.endswith(k)), self.config.get("default_text", ""))
        return text, language


REGISTRY = {"faster_whisper": FasterWhisperAdapter, "vosk": VoskAdapter, "mock": MockAdapter}


def get_adapter(provider: str, config: dict) -> ASRAdapter:
    if provider not in REGISTRY:
        raise ValueError(f"Unknown ASR provider '{provider}'")
    if provider == "mock" and not get_settings().allow_mock_asr:
        raise PermissionError("Mock ASR is disabled (set ALLOW_MOCK_ASR=1 for tests/demo only)")
    return REGISTRY[provider](config)
