import os
import re
import uuid
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import audit, current_user
from app.core.config import get_settings
from app.core.db import get_db
from app.models.entities import CandidateProfile, JobDescription, QuestionBankItem, ResumeDocument, User
from app.services.llm.groq_service import GroqService, LLMUnavailable
from app.services.workspace.dashboard import build_candidate_dashboard
from app.services.workspace.parsing import (
    analyze_jd_heuristic,
    extract_resume_text,
    extract_skills_from_text,
    summarize_text,
)

router = APIRouter(prefix="/api/workspace", tags=["workspace"])
ALLOWED_RESUME_EXT = {".pdf", ".txt", ".md"}


class ProfileIn(BaseModel):
    headline: str = Field(default="", max_length=200)
    target_role: str = Field(default="", max_length=140)
    experience_level: str = Field(default="intermediate", max_length=40)
    years_experience: float = Field(default=0.0, ge=0, le=60)
    location: str = Field(default="", max_length=120)
    bio: str = Field(default="", max_length=3000)
    skills: list[str] = Field(default_factory=list)
    preferred_topics: list[str] = Field(default_factory=list)
    github_url: str = Field(default="", max_length=255)
    linkedin_url: str = Field(default="", max_length=255)


def _profile_dict(user: User, p: CandidateProfile | None) -> dict:
    return {
        "user_id": user.id,
        "name": user.name,
        "email": user.email,
        "headline": p.headline if p else "",
        "target_role": p.target_role if p else "",
        "experience_level": p.experience_level if p else "intermediate",
        "years_experience": p.years_experience if p else 0.0,
        "location": p.location if p else "",
        "bio": p.bio if p else "",
        "skills": p.skills if p else [],
        "preferred_topics": p.preferred_topics if p else [],
        "github_url": p.github_url if p else "",
        "linkedin_url": p.linkedin_url if p else "",
        "updated_at": p.updated_at.isoformat() if p and p.updated_at else None,
    }


@router.get("/dashboard")
def get_dashboard(db: Session = Depends(get_db), user: User = Depends(current_user)):
    return build_candidate_dashboard(db, user)


@router.get("/progress")
def get_progress(db: Session = Depends(get_db), user: User = Depends(current_user)):
    dash = build_candidate_dashboard(db, user)
    return {
        "overview": dash["overview"],
        "trends": dash["trends"],
        "skill_gaps": dash["skill_gaps"],
        "speech_snapshot": dash["speech_snapshot"],
    }


@router.get("/profile")
def get_profile(db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = db.scalar(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    return _profile_dict(user, p)


@router.put("/profile")
def upsert_profile(body: ProfileIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if body.experience_level not in ("entry", "intermediate", "senior", "staff"):
        raise HTTPException(422, "experience_level must be entry, intermediate, senior, or staff")
    p = db.scalar(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    clean_skills = [s.strip() for s in body.skills if s.strip()][:50]
    clean_topics = [t.strip() for t in body.preferred_topics if t.strip()][:30]
    if not p:
        p = CandidateProfile(user_id=user.id)
        db.add(p)
    p.headline = body.headline.strip()
    p.target_role = body.target_role.strip()
    p.experience_level = body.experience_level
    p.years_experience = body.years_experience
    p.location = body.location.strip()
    p.bio = body.bio.strip()
    p.skills = clean_skills
    p.preferred_topics = clean_topics
    p.github_url = body.github_url.strip()
    p.linkedin_url = body.linkedin_url.strip()
    db.commit()
    db.refresh(p)
    audit(db, user.id, "profile_updated", f"profile:{p.id}", p.target_role)
    return _profile_dict(user, p)


# ---------- Resumes ----------
def _resume_dict(r: ResumeDocument) -> dict:
    return {
        "id": r.id,
        "filename": r.filename,
        "file_size": r.file_size,
        "mime_type": r.mime_type,
        "parsed_skills": r.parsed_skills,
        "summary": r.summary,
        "extracted_text": r.extracted_text,
        "is_active": r.is_active,
        "created_at": r.created_at.isoformat(),
    }


@router.get("/resumes")
def list_resumes(db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(
        select(ResumeDocument).where(ResumeDocument.user_id == user.id).order_by(ResumeDocument.created_at.desc())
    ).all()
    return [_resume_dict(r) for r in rows]


@router.post("/resumes", status_code=201)
async def upload_resume(file: UploadFile = File(...), db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = get_settings()
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_RESUME_EXT:
        raise HTTPException(415, f"Unsupported resume file type '{ext}'. Allowed: .pdf, .txt, .md")
    raw = await file.read(s.max_upload_mb * 1024 * 1024 + 1)
    if len(raw) > s.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"File exceeds {s.max_upload_mb} MB")
    try:
        extracted_text = extract_resume_text(raw, file.filename or "resume.txt")
    except ValueError as e:
        raise HTTPException(422, str(e))

    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", os.path.basename(file.filename or "resume.txt"))
    folder = os.path.join(s.storage_dir, "resumes", str(user.id))
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"{uuid.uuid4().hex}_{safe}")
    with open(path, "wb") as f:
        f.write(raw)

    parsed_skills = extract_skills_from_text(extracted_text)
    summary = summarize_text(extracted_text, 420)

    # Mark previous resumes inactive so the latest becomes active
    for prev in db.scalars(select(ResumeDocument).where(ResumeDocument.user_id == user.id, ResumeDocument.is_active.is_(True))).all():
        prev.is_active = False

    doc = ResumeDocument(
        user_id=user.id,
        filename=safe,
        storage_path=path,
        file_size=len(raw),
        mime_type=file.content_type or "application/octet-stream",
        extracted_text=extracted_text,
        parsed_skills=parsed_skills,
        summary=summary,
        is_active=True,
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    audit(db, user.id, "resume_uploaded", f"resume:{doc.id}", safe)
    return _resume_dict(doc)


@router.get("/resumes/{resume_id}/download")
def download_resume(resume_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    doc = db.get(ResumeDocument, resume_id)
    if not doc or doc.user_id != user.id:
        raise HTTPException(404, "Resume not found")
    if not os.path.isfile(doc.storage_path):
        raise HTTPException(404, "Resume file missing on disk")
    return FileResponse(doc.storage_path, filename=doc.filename)


@router.delete("/resumes/{resume_id}")
def delete_resume(resume_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    doc = db.get(ResumeDocument, resume_id)
    if not doc or doc.user_id != user.id:
        raise HTTPException(404, "Resume not found")
    if os.path.isfile(doc.storage_path):
        os.remove(doc.storage_path)
    db.delete(doc)
    db.commit()
    audit(db, user.id, "resume_deleted", f"resume:{resume_id}")
    return {"deleted": True}


# ---------- Job Descriptions ----------
class JDIn(BaseModel):
    title: str = Field(min_length=2, max_length=180)
    company: str = Field(default="", max_length=140)
    raw_text: str = Field(min_length=30, max_length=40000)


def _jd_dict(j: JobDescription) -> dict:
    return {
        "id": j.id,
        "title": j.title,
        "company": j.company,
        "raw_text": j.raw_text,
        "extracted_skills": j.extracted_skills,
        "key_requirements": j.key_requirements,
        "matched_skills": j.matched_skills,
        "missing_skills": j.missing_skills,
        "match_score": j.match_score,
        "analysis_summary": j.analysis_summary,
        "analysis_mode": j.analysis_mode,
        "created_at": j.created_at.isoformat(),
    }


def _run_jd_analysis(db: Session, user: User, jd: JobDescription) -> JobDescription:
    profile = db.scalar(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    resume = db.scalar(
        select(ResumeDocument)
        .where(ResumeDocument.user_id == user.id)
        .order_by(ResumeDocument.is_active.desc(), ResumeDocument.created_at.desc())
    )
    resume_skills = list({*(profile.skills if profile else []), *(resume.parsed_skills if resume else [])})
    resume_summary = resume.extracted_text[:3000] if resume else f"Skills: {', '.join(resume_skills)}"

    analysis = None
    if GroqService.is_configured():
        try:
            res = GroqService().analyze_job_description(jd.raw_text[:6000], resume_summary)
            analysis = res.model_dump() | {"analysis_mode": "groq"}
        except LLMUnavailable:
            analysis = None

    if analysis is None:
        analysis = analyze_jd_heuristic(jd.raw_text, resume_skills)

    jd.extracted_skills = analysis["extracted_skills"]
    jd.key_requirements = analysis["key_requirements"]
    jd.matched_skills = analysis["matched_skills"]
    jd.missing_skills = analysis["missing_skills"]
    jd.match_score = analysis["match_score"]
    jd.analysis_summary = analysis["analysis_summary"]
    jd.analysis_mode = analysis["analysis_mode"]
    db.commit()
    db.refresh(jd)
    audit(db, user.id, "jd_analyzed", f"jd:{jd.id}", jd.title)
    return jd


@router.get("/job-descriptions")
def list_jds(db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(
        select(JobDescription).where(JobDescription.user_id == user.id).order_by(JobDescription.created_at.desc())
    ).all()
    return [_jd_dict(j) for j in rows]


@router.post("/job-descriptions", status_code=201)
def create_and_analyze_jd(body: JDIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    jd = JobDescription(
        user_id=user.id,
        title=body.title.strip(),
        company=body.company.strip(),
        raw_text=body.raw_text.strip(),
    )
    db.add(jd)
    db.commit()
    db.refresh(jd)
    return _jd_dict(_run_jd_analysis(db, user, jd))


@router.post("/job-descriptions/{jd_id}/analyze")
def reanalyze_jd(jd_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    jd = db.get(JobDescription, jd_id)
    if not jd or jd.user_id != user.id:
        raise HTTPException(404, "Job description not found")
    return _jd_dict(_run_jd_analysis(db, user, jd))


@router.delete("/job-descriptions/{jd_id}")
def delete_jd(jd_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    jd = db.get(JobDescription, jd_id)
    if not jd or jd.user_id != user.id:
        raise HTTPException(404, "Job description not found")
    db.delete(jd)
    db.commit()
    audit(db, user.id, "jd_deleted", f"jd:{jd_id}")
    return {"deleted": True}


# ---------- Question Bank ----------
class QuestionCreateIn(BaseModel):
    topic: str = Field(min_length=2, max_length=120)
    difficulty: str = "intermediate"
    category: str = "technical"
    question_text: str = Field(min_length=10, max_length=2000)
    expected_points: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)


@router.get("/question-bank")
def list_question_bank(
    topic: str | None = None,
    difficulty: str | None = None,
    category: str | None = None,
    q: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    stmt = select(QuestionBankItem)
    if topic:
        stmt = stmt.where(QuestionBankItem.topic.ilike(f"%{topic}%"))
    if difficulty:
        stmt = stmt.where(QuestionBankItem.difficulty == difficulty)
    if category:
        stmt = stmt.where(QuestionBankItem.category == category)
    if q:
        stmt = stmt.where(or_(QuestionBankItem.question_text.ilike(f"%{q}%"), QuestionBankItem.topic.ilike(f"%{q}%")))

    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(QuestionBankItem.id.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    topics = db.scalars(select(QuestionBankItem.topic).distinct().order_by(QuestionBankItem.topic)).all()
    return {
        "items": [
            {
                "id": item.id,
                "topic": item.topic,
                "difficulty": item.difficulty,
                "category": item.category,
                "question_text": item.question_text,
                "expected_points": item.expected_points,
                "tags": item.tags,
                "source": item.source,
            }
            for item in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
        "topics": topics,
    }


@router.post("/question-bank", status_code=201)
def add_question_bank_item(body: QuestionCreateIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if body.difficulty not in ("easy", "intermediate", "hard"):
        raise HTTPException(422, "difficulty must be easy, intermediate, or hard")
    if body.category not in ("technical", "behavioral", "system_design", "communication"):
        raise HTTPException(422, "Invalid category")
    item = QuestionBankItem(
        topic=body.topic.strip(),
        difficulty=body.difficulty,
        category=body.category,
        question_text=body.question_text.strip(),
        expected_points=[p.strip() for p in body.expected_points if p.strip()],
        tags=[t.strip() for t in body.tags if t.strip()],
        source="custom",
        created_by=user.id,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return {
        "id": item.id,
        "topic": item.topic,
        "difficulty": item.difficulty,
        "category": item.category,
        "question_text": item.question_text,
        "expected_points": item.expected_points,
        "tags": item.tags,
        "source": item.source,
    }
