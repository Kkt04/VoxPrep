from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel

from app.api.deps import RESUME_EXT, read_upload
from app.services.workspace.documents import extract_document_text, extract_profile, redact_contacts
from app.services.workspace.parsing import (
    extract_resume_structure_and_claims,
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
        text = extract_document_text(raw, file.filename or "resume.txt")
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:  # pypdf on a corrupt PDF
        raise HTTPException(422, f"Could not read resume: {type(e).__name__}")
    st = extract_resume_structure_and_claims(text)
    profile = extract_profile(text)
    return {
        "text": text,
        "skills": extract_skills_from_text(text),
        # The stored summary is shared with question generation and the judge: keep contact details out of it.
        "summary": summarize_text(redact_contacts(text), 420),
        "profile": profile,
        "projects": st["parsed_projects"],
        "experience": st["parsed_experience"],
        "education": st["parsed_education"],
        "achievements": st["parsed_achievements"],
        "claims": st["claims"],
    }


@router.post("/document")
async def document_text(file: UploadFile = File(...)):
    """Plain text of an uploaded document (job descriptions): .pdf, .docx, .txt, .md."""
    raw, _ = await read_upload(file, RESUME_EXT, kind="document")
    try:
        text = extract_document_text(raw, file.filename or "document.txt")
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:
        raise HTTPException(422, f"Could not read document: {type(e).__name__}")
    return {"text": text[:40000], "characters": len(text)}


@router.post("/skills")
def skills(body: TextIn):
    return {"skills": extract_skills_from_text(body.text)}
