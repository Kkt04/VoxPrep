"""Shared dependencies: service-token auth and temp-file handling for uploads."""
import hmac
import os
import re
import tempfile
from contextlib import contextmanager

from fastapi import Header, HTTPException, UploadFile

from app.config import get_settings

AUDIO_EXT = {".wav", ".flac", ".mp3"}
RESUME_EXT = {".pdf", ".docx", ".txt", ".md"}


def require_service_token(x_service_token: str | None = Header(default=None)) -> None:
    """Fail closed: no AI_SERVICE_TOKEN configured -> 503 on every /v1 route; wrong/missing -> 401."""
    expected = get_settings().ai_service_token
    if not expected:
        raise HTTPException(503, "AI service is not configured: AI_SERVICE_TOKEN is unset")
    if not x_service_token or not hmac.compare_digest(x_service_token.encode(), expected.encode()):
        raise HTTPException(401, "Invalid or missing X-Service-Token")


def ext_of(filename: str | None) -> str:
    return os.path.splitext(filename or "")[1].lower()


async def read_upload(file: UploadFile, allowed: set[str], kind: str = "audio") -> tuple[bytes, str]:
    ext = ext_of(file.filename)
    if ext not in allowed:
        allowed_s = ", ".join(sorted(e.lstrip(".") for e in allowed))
        raise HTTPException(415, f"Unsupported {kind} file type '{ext or '(none)'}'. Allowed: {allowed_s}")
    limit = get_settings().max_upload_mb * 1024 * 1024
    raw = await file.read(limit + 1)
    if len(raw) > limit:
        raise HTTPException(413, f"File exceeds {get_settings().max_upload_mb} MB")
    if not raw:
        raise HTTPException(422, f"Uploaded {kind} file is empty")
    return raw, ext


@contextmanager
def temp_file(raw: bytes, filename: str | None):
    """Write bytes to a NamedTemporaryFile that keeps the original basename/extension; always deleted."""
    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", os.path.basename(filename or "upload"))[-80:]
    f = tempfile.NamedTemporaryFile(prefix="voxprep_", suffix="_" + safe, delete=False)
    try:
        f.write(raw)
        f.close()
        yield f.name
    finally:
        try:
            os.unlink(f.name)
        except FileNotFoundError:
            pass
