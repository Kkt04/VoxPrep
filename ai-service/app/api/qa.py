from fastapi import APIRouter
from pydantic import BaseModel

from app.services.qa.checks import evaluate_qa_checks

router = APIRouter(prefix="/v1/qa", tags=["qa"])


class QaChecksIn(BaseModel):
    target_role: str = ""
    resume_text: str = ""
    jd_text: str = ""
    sample_answer: str = ""
    modes: list[dict] = []
    questions: list[dict] = []
    evaluation: dict = {}
    evaluation_repeat: dict = {}
    valid_schema: bool = False


@router.post("/checks")
def qa_checks(body: QaChecksIn):
    checks, diagnostics = evaluate_qa_checks(body.model_dump(), body.questions, body.evaluation, body.evaluation_repeat, body.valid_schema)
    return {"checks": checks, "diagnostics": diagnostics}
