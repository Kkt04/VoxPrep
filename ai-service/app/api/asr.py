import json
import logging

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from app.api.audio import inspect_path
from app.api.deps import AUDIO_EXT, read_upload, temp_file
from app.logging_config import log_event
from app.services.audio.analysis import AudioError
from app.services.speech.adapters import EngineNotInstalled, get_adapter

router = APIRouter(prefix="/v1", tags=["asr"])


@router.post("/asr/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    provider: str = Form(...),
    config: str = Form("{}"),
    language: str | None = Form(None),
):
    try:
        cfg = json.loads(config or "{}")
    except json.JSONDecodeError:
        raise HTTPException(422, "config must be a JSON object string")
    if not isinstance(cfg, dict):
        raise HTTPException(422, "config must be a JSON object")
    try:
        adapter = get_adapter(provider, cfg)
    except PermissionError as e:  # mock disabled
        raise HTTPException(503, str(e))
    except ValueError as e:  # unknown provider
        raise HTTPException(422, str(e))

    raw, ext = await read_upload(file, AUDIO_EXT)
    with temp_file(raw, file.filename) as path:
        try:
            inspect_path(path, ext)  # reject undecodable audio before invoking an engine
        except AudioError:
            raise HTTPException(422, "Corrupted or undecodable audio file")
        try:
            res = adapter.transcribe(path, language or None)
        except EngineNotInstalled as e:
            log_event(logging.WARNING, "asr_engine_missing", "ASR engine not installed", provider=provider)
            raise HTTPException(503, str(e))
        except ValueError as e:
            raise HTTPException(422, str(e))
        except Exception as e:
            log_event(logging.ERROR, "asr_transcribe_failed", "ASR transcription failed", provider=provider, error=type(e).__name__)
            raise HTTPException(502, f"ASR provider '{provider}' failed: {type(e).__name__}: {e}"[:500])
    log_event(logging.INFO, "asr_transcribe_ok", "ASR transcription completed", provider=adapter.provider, latency_ms=round(res.latency_ms, 2))
    return {"text": res.text, "latency_ms": round(res.latency_ms, 2), "language": res.language, "provider": adapter.provider, "segments": res.segments}
