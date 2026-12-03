import soundfile as sf
from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile

from app.api.deps import AUDIO_EXT, read_upload, temp_file
from app.services.audio.analysis import AudioError, analyze, load_audio
from app.services.audio.speech_analytics import analyze_speech, compute_waveform_peaks

router = APIRouter(prefix="/v1", tags=["audio"])


def inspect_path(path: str, ext: str) -> dict:
    """Mirrors the old dataset-upload validation (sf.info, frames == 0 -> invalid), librosa fallback for mp3."""
    try:
        info = sf.info(path)
        if info.frames == 0 or info.samplerate <= 0:
            raise AudioError("Audio file contains no samples")
        return {"duration_s": round(float(info.duration), 3), "sample_rate": int(info.samplerate), "channels": int(info.channels)}
    except AudioError:
        raise
    except Exception as e:
        if ext != ".mp3":
            raise AudioError(f"Cannot decode audio: {e}") from e
    data, sr = load_audio(path)  # raises AudioError
    return {"duration_s": round(data.shape[0] / sr, 3), "sample_rate": sr, "channels": int(data.shape[1])}


@router.post("/audio/inspect")
async def inspect_audio(file: UploadFile = File(...)):
    raw, ext = await read_upload(file, AUDIO_EXT)
    with temp_file(raw, file.filename) as path:
        try:
            return inspect_path(path, ext)
        except AudioError:
            raise HTTPException(422, "Corrupted or undecodable audio file")


@router.post("/audio/analyze")
async def analyze_audio(file: UploadFile = File(...)):
    raw, _ = await read_upload(file, AUDIO_EXT)
    with temp_file(raw, file.filename) as path:
        try:
            return analyze(path)
        except AudioError as e:
            raise HTTPException(422, str(e))


@router.post("/audio/waveform")
async def waveform(file: UploadFile = File(...), num_peaks: int = Query(120, ge=1, le=4000)):
    raw, _ = await read_upload(file, AUDIO_EXT)
    with temp_file(raw, file.filename) as path:
        try:
            return {"peaks": compute_waveform_peaks(path, num_peaks)}
        except AudioError as e:
            raise HTTPException(422, str(e))


@router.post("/speech/analyze")
async def speech_analyze(file: UploadFile | None = File(None), transcript: str = Form("")):
    """Audio is optional. Like the old implementation, undecodable audio degrades to
    transcript-only analytics (audio_analysis = null) instead of failing the request."""
    if file is None or not file.filename:
        return analyze_speech(None, transcript)
    raw, _ = await read_upload(file, AUDIO_EXT)
    with temp_file(raw, file.filename) as path:
        return analyze_speech(path, transcript)
