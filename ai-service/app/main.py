"""VoxPrep AI stateless AI/speech service. Contract: docs/AI_SERVICE_CONTRACT.md.

No database, no users: the TypeScript backend (server/) owns persistence and authenticates to this
service with `X-Service-Token`. Run: `uvicorn app.main:app --host 127.0.0.1 --port 8000`.
"""
import logging

from fastapi import APIRouter, Depends, FastAPI

from app.api import asr, audio, interviewer, llm, metrics, qa, text, tts
from app.api.deps import require_service_token
from app.config import get_settings
from app.services.audio.analysis import active_vad_type
from app.services.llm.groq_service import GroqService
from app.services.speech.adapters import provider_availability
from app.services.tts import tts_configured

logging.basicConfig(level=logging.INFO)

app = FastAPI(title="VoxPrep AI Service", version="1.0.0", docs_url="/docs", redoc_url=None)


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
