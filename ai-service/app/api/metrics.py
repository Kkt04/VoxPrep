from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.services.audio.speech_analytics import compare_transcripts
from app.services.evaluation import metrics as M

router = APIRouter(prefix="/v1/metrics", tags=["metrics"])


class WerIn(BaseModel):
    reference: str
    hypothesis: str = ""


class KappaIn(BaseModel):
    a: list
    b: list


class RunRow(BaseModel):
    sample_id: int | str
    wer: float | None = None
    cer: float | None = None
    latency_ms: float | None = None
    failed: bool = False


class CompareIn(BaseModel):
    base: list[RunRow]
    cand: list[RunRow]
    wer_threshold: float = 0.02


@router.post("/wer")
def wer_cer(body: WerIn):
    try:
        return {
            "wer": round(M.wer(body.reference, body.hypothesis), 4),
            "cer": round(M.cer(body.reference, body.hypothesis), 4),
            "transcript_diff": compare_transcripts(body.reference, body.hypothesis),
        }
    except ValueError as e:
        raise HTTPException(422, str(e))


@router.post("/kappa")
def kappa(body: KappaIn):
    try:
        return {"kappa": M.cohens_kappa(body.a, body.b)}
    except ValueError as e:
        raise HTTPException(422, str(e))


@router.post("/compare-runs")
def compare_runs(body: CompareIn):
    return M.compare_runs([r.model_dump() for r in body.base], [r.model_dump() for r in body.cand], wer_threshold=body.wer_threshold)
