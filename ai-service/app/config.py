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

    # ---- Answer evaluation (LLM-as-a-judge). Provider-agnostic: any OpenAI-compatible chat endpoint. ----
    # EVAL_PROVIDER: groq | gemini | openrouter | openai | openai_compatible (needs EVAL_BASE_URL).
    # Defaults: provider "groq" when GROQ_API_KEY is set; model EVAL_MODEL, else GROQ_MODEL for groq.
    eval_provider: str = field(default_factory=lambda: os.getenv("EVAL_PROVIDER", "").strip().lower())
    eval_model: str = field(default_factory=lambda: os.getenv("EVAL_MODEL", "").strip())
    eval_api_key: str = field(default_factory=lambda: os.getenv("EVAL_API_KEY", "").strip())
    eval_base_url: str = field(default_factory=lambda: os.getenv("EVAL_BASE_URL", "").strip())
    eval_fallback_provider: str = field(default_factory=lambda: os.getenv("EVAL_FALLBACK_PROVIDER", "").strip().lower())
    eval_fallback_model: str = field(default_factory=lambda: os.getenv("EVAL_FALLBACK_MODEL", "").strip())
    eval_fallback_api_key: str = field(default_factory=lambda: os.getenv("EVAL_FALLBACK_API_KEY", "").strip())
    eval_fallback_base_url: str = field(default_factory=lambda: os.getenv("EVAL_FALLBACK_BASE_URL", "").strip())
    eval_timeout_s: float = field(default_factory=lambda: float(os.getenv("EVAL_TIMEOUT_S", "45") or 45))
    eval_max_retries: int = field(default_factory=lambda: max(1, _int("EVAL_MAX_RETRIES", 3)))
    eval_max_wait_s: float = field(default_factory=lambda: float(os.getenv("EVAL_MAX_WAIT_S", "20") or 20))
    eval_reasoning_effort: str = field(default_factory=lambda: os.getenv("EVAL_REASONING_EFFORT", "low").strip() or "low")
    # Offline/dev only: score with the keyword heuristic when no LLM is reachable (always labelled). Off by default
    # so a provider outage yields a visible "evaluation failed" state instead of a made-up number.
    eval_allow_heuristic: bool = field(default_factory=lambda: os.getenv("EVAL_ALLOW_HEURISTIC", "0") == "1")
    gemini_api_key: str = field(default_factory=lambda: os.getenv("GEMINI_API_KEY", "").strip())
    openrouter_api_key: str = field(default_factory=lambda: os.getenv("OPENROUTER_API_KEY", "").strip())
    openai_api_key: str = field(default_factory=lambda: os.getenv("OPENAI_API_KEY", "").strip())


def get_settings() -> Settings:
    return Settings()
