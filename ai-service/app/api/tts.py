import logging

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from app.logging_config import log_event
from app.services.tts import TTSFailed, TTSNotConfigured, synthesize

router = APIRouter(prefix="/v1/tts", tags=["tts"])


class TtsIn(BaseModel):
    text: str = Field(min_length=1, max_length=1200)
    voice: str | None = None


@router.post("/synthesize")
def tts_synthesize(body: TtsIn):
    try:
        audio, ctype = synthesize(body.text, body.voice)
    except TTSNotConfigured as e:
        raise HTTPException(503, str(e))
    except TTSFailed as e:
        log_event(logging.WARNING, "tts_failed", "TTS synthesis failed", error=type(e).__name__)
        raise HTTPException(502, str(e))
    log_event(logging.INFO, "tts_synthesized", "TTS audio synthesized", content_type=ctype, bytes=len(audio))
    return Response(content=audio, media_type=ctype)
