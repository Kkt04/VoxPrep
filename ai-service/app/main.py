"""VoxPrep AI stateless AI/speech service. Contract: docs/AI_SERVICE_CONTRACT.md.

No database, no users: the TypeScript backend (server/) owns persistence and authenticates to this
service with `X-Service-Token`. Run: `uvicorn app.main:app --host 127.0.0.1 --port 8000`.
"""
import logging
import time
import uuid

from fastapi import APIRouter, Depends, FastAPI, Request

from app.api import asr, audio, interviewer, llm, metrics, qa, text, tts
from app.api.deps import require_service_token
from app.config import get_settings
from app.logging_config import log_event, request_id_var
from app.services.audio.analysis import active_vad_type
from app.services.llm.groq_service import GroqService
from app.services.speech.adapters import provider_availability
from app.services.tts import tts_configured

app = FastAPI(title="VoxPrep AI Service", version="1.0.0", docs_url="/docs", redoc_url=None)


@app.middleware("http")
async def request_logging_middleware(request: Request, call_next):
    req_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    token = request_id_var.set(req_id)
    start = time.perf_counter()
    try:
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        response.headers["X-Request-Id"] = req_id
        lvl = logging.ERROR if response.status_code >= 500 else (logging.WARNING if response.status_code >= 400 else (logging.DEBUG if request.url.path in ("/health", "/v1/health") else logging.INFO))
        log_event(
            lvl,
            "http_request",
            "HTTP request completed",
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            duration_ms=duration_ms,
        )
        return response
    except Exception as exc:
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        log_event(
            logging.ERROR,
            "http_request_error",
            "Unhandled AI service error",
            method=request.method,
            path=request.url.path,
            duration_ms=duration_ms,
            error=f"{type(exc).__name__}: {exc}",
        )
        raise
    finally:
        request_id_var.reset(token)


@app.get("/health", tags=["health"])
def liveness():
    """Unauthenticated liveness probe for container healthchecks (reveals nothing)."""
    return {"status": "ok"}


health_router = APIRouter(prefix="/v1", tags=["health"])


@health_router.get("/health")
def health():
    return {
        "status": "ok",
        "groq_configured": GroqService.is_configured(),
        "groq_model": get_settings().groq_model or "",
        "asr_providers": provider_availability(),
        "vad": active_vad_type(),
        "tts_configured": tts_configured(),
    }


_auth = [Depends(require_service_token)]
for r in (health_router, audio.router, asr.router, metrics.router, text.router, llm.router, qa.router, interviewer.router, tts.router):
    app.include_router(r, dependencies=_auth)
