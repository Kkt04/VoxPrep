"""Structured JSON logging for the stateless VoxPrep Python AI service."""
import contextvars
import json
import logging
import os
from datetime import datetime, timezone

request_id_var: contextvars.ContextVar[str | None] = contextvars.ContextVar("request_id", default=None)

_SENSITIVE_KEYS = frozenset(
    {
        "password",
        "password_hash",
        "token",
        "access_token",
        "secret",
        "api_key",
        "groq_api_key",
        "ai_service_token",
        "x_service_token",
        "authorization",
        "cookie",
    }
)


def _redact(obj):
    if isinstance(obj, dict):
        return {
            k: ("[REDACTED]" if str(k).lower() in _SENSITIVE_KEYS else _redact(v))
            for k, v in obj.items()
        }
    if isinstance(obj, list):
        return [_redact(v) for v in obj]
    return obj


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "service": "voxprep-ai-service",
            "logger": record.name,
            "message": record.getMessage(),
        }
        req_id = request_id_var.get()
        if req_id:
            payload["request_id"] = req_id
        extra = getattr(record, "extra_fields", None)
        if isinstance(extra, dict):
            payload.update(_redact(extra))
        if record.exc_info:
            payload["error"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def _resolve_level() -> int:
    raw = os.getenv("LOG_LEVEL", "").strip().upper()
    if raw in ("DEBUG", "INFO", "WARNING", "WARN", "ERROR"):
        return logging.WARNING if raw == "WARN" else getattr(logging, raw)
    env = os.getenv("APP_ENV", "development").strip().lower()
    if env in ("development", "dev", "local"):
        return logging.DEBUG
    return logging.INFO


def configure_logging() -> logging.Logger:
    root = logging.getLogger("voxprep.ai")
    level = _resolve_level()
    root.setLevel(level)
    if not root.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(JsonFormatter())
        root.addHandler(handler)
    else:
        for h in root.handlers:
            h.setFormatter(JsonFormatter())
    root.propagate = False
    return root


logger = configure_logging()


def log_event(level: int, action: str, message: str, **fields: object) -> None:
    logger.log(level, message, extra={"extra_fields": {"action": action, **fields}})
