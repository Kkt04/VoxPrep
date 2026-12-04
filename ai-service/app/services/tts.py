"""Text-to-speech for the AI interviewer.

Provider: Groq's OpenAI-compatible `POST /audio/speech`. Enabled only when GROQ_API_KEY, GROQ_TTS_MODEL and
GROQ_TTS_VOICE are all set; otherwise `synthesize` raises TTSNotConfigured and the browser falls back to its own
on-device speech synthesis (the UI labels which voice is in use).

This is request/response TTS: the whole utterance is generated, then played. It is not streaming audio.
"""
import httpx

from app.config import get_settings
from app.services.llm.groq_service import GroqService

MAX_CHARS = 1200


class TTSNotConfigured(RuntimeError):
    pass


class TTSFailed(RuntimeError):
    pass


def tts_configured() -> bool:
    s = get_settings()
    return bool(s.groq_api_key and s.groq_tts_model and s.groq_tts_voice)


def synthesize(text: str, voice: str | None = None, timeout: float = 30.0) -> tuple[bytes, str]:
    s = get_settings()
    if not tts_configured():
        raise TTSNotConfigured("TTS is not configured: set GROQ_API_KEY, GROQ_TTS_MODEL and GROQ_TTS_VOICE.")
    payload = {
        "model": s.groq_tts_model,
        "voice": voice or s.groq_tts_voice,
        "input": text[:MAX_CHARS],
        "response_format": "wav",
    }
    headers = {"Authorization": f"Bearer {s.groq_api_key}"}
    try:
        with httpx.Client(transport=GroqService.default_transport, timeout=timeout) as client:
            r = client.post(f"{s.groq_base_url.rstrip('/')}/audio/speech", json=payload, headers=headers)
    except (httpx.TimeoutException, httpx.TransportError) as e:
        raise TTSFailed(f"TTS provider unreachable ({type(e).__name__})")
    if r.status_code >= 400:
        raise TTSFailed(f"TTS provider rejected the request (HTTP {r.status_code}). Check GROQ_TTS_MODEL / GROQ_TTS_VOICE.")
    ctype = r.headers.get("content-type", "audio/wav").split(";")[0].strip() or "audio/wav"
    if not ctype.startswith("audio/") or not r.content:
        raise TTSFailed("TTS provider returned no audio")
    return r.content, ctype
