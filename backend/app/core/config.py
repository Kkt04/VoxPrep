import os
from dataclasses import dataclass, field
from pathlib import Path
from dotenv import load_dotenv


def load_env() -> None:
    """Load environment variables from .env without overriding existing process env vars."""
    here = Path(__file__).resolve()
    for candidate in (here.parents[2] / ".env", here.parents[3] / ".env"):
        if candidate.is_file():
            load_dotenv(candidate, override=False)
            return
    load_dotenv(override=False)


load_env()


@dataclass
class Settings:
    database_url: str = field(default_factory=lambda: os.getenv("DATABASE_URL", "sqlite:///./voxprep.db"))
    secret_key: str = field(default_factory=lambda: os.getenv("SECRET_KEY", ""))
    token_minutes: int = field(default_factory=lambda: int(os.getenv("TOKEN_MINUTES", "60")))
    storage_dir: str = field(default_factory=lambda: os.getenv("STORAGE_DIR", "./storage"))
    max_upload_mb: int = field(default_factory=lambda: int(os.getenv("MAX_UPLOAD_MB", "25")))
    groq_api_key: str = field(default_factory=lambda: os.getenv("GROQ_API_KEY", ""))
    groq_model: str = field(default_factory=lambda: os.getenv("GROQ_MODEL", ""))
    groq_base_url: str = field(default_factory=lambda: os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1"))
    # Mock ASR is for tests/demo only and is always labelled "mock" in results.
    allow_mock_asr: bool = field(default_factory=lambda: os.getenv("ALLOW_MOCK_ASR", "0") == "1")
    cors_origins: str = field(
        default_factory=lambda: os.getenv(
            "CORS_ORIGINS",
            "http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001,http://localhost:3002,http://127.0.0.1:3002",
        )
    )
    app_env: str = field(default_factory=lambda: os.getenv("APP_ENV", "production").lower())
    enable_demo_auth: bool = field(default_factory=lambda: os.getenv("ENABLE_DEMO_AUTH", "0") == "1")
    demo_user_password: str = field(default_factory=lambda: os.getenv("DEMO_USER_PASSWORD", ""))


def is_demo_auth_enabled(s: Settings) -> bool:
    return s.app_env in ("development", "dev", "local", "test") and s.enable_demo_auth and bool(s.demo_user_password)


def get_settings() -> Settings:
    s = Settings()
    if not s.secret_key:
        raise RuntimeError("SECRET_KEY env var is required (see .env.example).")
    return s
