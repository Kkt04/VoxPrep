from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel

from app.api.deps import RESUME_EXT, read_upload
from app.services.workspace.parsing import (
    extract_resume_structure_and_claims,
    extract_resume_text,
    extract_skills_from_text,
    summarize_text,
)

router = APIRouter(prefix="/v1/text", tags=["text"])


class TextIn(BaseModel):
    text: str = ""


@router.post("/resume")
async def parse_resume(file: UploadFile = File(...)):
    raw, _ = await read_upload(file, RESUME_EXT, kind="resume")
    try:
        text = extract_resume_text(raw, file.filename or "resume.txt")
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:  # pypdf on a corrupt PDF
        raise HTTPException(422, f"Could not read resume: {type(e).__name__}")
    st = extract_resume_structure_and_claims(text)
    return {
        "text": text,
        "skills": extract_skills_from_text(text),
        "summary": summarize_text(text, 420),
        "projects": st["parsed_projects"],
        "experience": st["parsed_experience"],
        "education": st["parsed_education"],
        "achievements": st["parsed_achievements"],
        "claims": st["claims"],
    }


@router.post("/skills")
def skills(body: TextIn):
    return {"skills": extract_skills_from_text(body.text)}
