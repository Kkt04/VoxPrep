import time
from dataclasses import dataclass
from abc import ABC, abstractmethod


@dataclass
class ASRResult:
    text: str
    latency_ms: float
    language: str | None = None
    # Optional word/segment timing: [{"start": s, "end": s, "text": str}]
    segments: list | None = None


class ASRAdapter(ABC):
    provider: str = "base"

    def __init__(self, config: dict):
        self.config = config or {}

    @abstractmethod
    def _transcribe(self, audio_path: str, language: str | None) -> tuple[str, str | None]: ...

    def transcribe(self, audio_path: str, language: str | None = None) -> ASRResult:
        t0 = time.perf_counter()
        out = self._transcribe(audio_path, language)
        text, lang = out[0], out[1]
        segments = out[2] if len(out) > 2 else None
        return ASRResult(text=text.strip(), latency_ms=(time.perf_counter() - t0) * 1000, language=lang, segments=segments)
