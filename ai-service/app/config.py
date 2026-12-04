"""Environment-only configuration for the stateless AI/speech service.

Settings are re-read from the process environment on every call so tests (and operators) can change
them without restarting. The repo-root `.env` (or `ai-service/.env`) is loaded once with override=False,
so real environment variables always win.
"""
import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv


def load_env() -> None:
    if os.getenv("AI_SERVICE_SKIP_DOTENV") == "1":
        return
    here = Path(__file__).resolve()
    for candidate in (here.parents[1] / ".env", here.parents[2] / ".env"):
        if candidate.is_file():
            load_dotenv(candidate, override=False)
            return


load_env()


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


@dataclass
class Settings:
    ai_service_token: str = field(default_factory=lambda: os.getenv("AI_SERVICE_TOKEN", ""))
    groq_api_key: str = field(default_factory=lambda: os.getenv("GROQ_API_KEY", ""))
    groq_model: str = field(default_factory=lambda: os.getenv("GROQ_MODEL", ""))
    groq_base_url: str = field(default_factory=lambda: os.getenv("GROQ_BASE_URL", "") or "https://api.groq.com/openai/v1")
    # Optional speech models on the same Groq account. Each is enabled only when its model id is set.
    groq_asr_model: str = field(default_factory=lambda: os.getenv("GROQ_ASR_MODEL", ""))   # e.g. a Whisper model id
    groq_tts_model: str = field(default_factory=lambda: os.getenv("GROQ_TTS_MODEL", ""))
    groq_tts_voice: str = field(default_factory=lambda: os.getenv("GROQ_TTS_VOICE", ""))
    # Mock ASR is for tests/demo only and is always labelled "mock" in results.
    allow_mock_asr: bool = field(default_factory=lambda: os.getenv("ALLOW_MOCK_ASR", "0") == "1")
    max_upload_mb: int = field(default_factory=lambda: _int("MAX_UPLOAD_MB", 25))
    # VAD backend: "auto" (WebRTC if installed, else energy), "webrtc", or "energy".
    vad_backend: str = field(default_factory=lambda: os.getenv("VAD_BACKEND", "auto").strip().lower() or "auto")
    vad_aggressiveness: int = field(default_factory=lambda: min(3, max(0, _int("VAD_AGGRESSIVENESS", 2))))


def get_settings() -> Settings:
    return Settings()
