import os
import re
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import audit, current_user
from app.core.config import get_settings
from app.core.db import get_db
from app.models.entities import (
    CandidateProfile,
    JobDescription,
    PreparationPlan,
    PreparationTask,
    QuestionBankItem,
    ReadinessAssessment,
    ReadinessProfile,
    ResumeClaim,
    ResumeDocument,
    User,
)
from app.services.llm.groq_service import GroqService, LLMUnavailable
from app.services.workspace.assessment import (
    ASSESSMENT_TECH_QUESTIONS,
    INTERVIEW_MODES_INFO,
    TARGET_ROLES,
    build_preparation_plan,
    evaluate_readiness,
)
from app.services.workspace.dashboard import build_candidate_dashboard
from app.services.workspace.parsing import (
    analyze_jd_heuristic,
    extract_resume_structure_and_claims,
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
    education: str = Field(default="", max_length=200)
    location: str = Field(default="", max_length=120)
    bio: str = Field(default="", max_length=3000)
    skills: list[str] = Field(default_factory=list)
    preferred_topics: list[str] = Field(default_factory=list)
    preferred_languages: list[str] = Field(default_factory=list)
    target_companies: list[str] = Field(default_factory=list)
    goals: str = Field(default="", max_length=2000)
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
        "education": p.education if p else "",
        "location": p.location if p else "",
        "bio": p.bio if p else "",
        "skills": p.skills if p else [],
        "preferred_topics": p.preferred_topics if p else [],
        "preferred_languages": p.preferred_languages if p else ["English"],
        "target_companies": p.target_companies if p else [],
        "goals": p.goals if p else "",
        "readiness_completed": p.readiness_completed if p else False,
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
        "readiness": dash["readiness"],
        "preparation_plan": dash["preparation_plan"],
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
    if not p:
        p = CandidateProfile(user_id=user.id)
        db.add(p)
    p.headline = body.headline.strip()
    p.target_role = body.target_role.strip()
    p.experience_level = body.experience_level
    p.years_experience = body.years_experience
    p.education = body.education.strip()
    p.location = body.location.strip()
    p.bio = body.bio.strip()
    p.skills = [s.strip() for s in body.skills if s.strip()][:50]
    p.preferred_topics = [t.strip() for t in body.preferred_topics if t.strip()][:30]
    p.preferred_languages = [l.strip() for l in body.preferred_languages if l.strip()][:10] or ["English"]
    p.target_companies = [c.strip() for c in body.target_companies if c.strip()][:20]
    p.goals = body.goals.strip()
    p.github_url = body.github_url.strip()
    p.linkedin_url = body.linkedin_url.strip()
    db.commit()
    db.refresh(p)
    audit(db, user.id, "profile_updated", f"profile:{p.id}", p.target_role)
    return _profile_dict(user, p)


# ---------- Readiness Assessment ----------
class AssessmentProgressIn(BaseModel):
    current_step: int = Field(default=1, ge=1, le=5)
    responses: dict = Field(default_factory=dict)


def _readiness_profile_dict(rp: ReadinessProfile | None) -> dict | None:
    if not rp:
        return None
    return {
        "id": rp.id,
        "assessment_id": rp.assessment_id,
        "self_reported_skills": rp.self_reported_skills,
        "confidence_map": rp.confidence_map,
        "objective_quiz_score": rp.objective_quiz_score,
        "strongest_areas": rp.strongest_areas,
        "knowledge_gaps": rp.knowledge_gaps,
        "communication_strengths": rp.communication_strengths,
        "improvement_areas": rp.improvement_areas,
        "recommended_difficulty": rp.recommended_difficulty,
        "suggested_modes": rp.suggested_modes,
        "recommended_topics": rp.recommended_topics,
        "updated_at": rp.updated_at.isoformat() if rp.updated_at else None,
    }


@router.get("/assessment/questions")
def get_assessment_questions(user: User = Depends(current_user)):
    return {
        "target_roles": TARGET_ROLES,
        "interview_modes": INTERVIEW_MODES_INFO,
        "technical_questions": [
            {
                "id": q["id"],
                "topic": q["topic"],
                "difficulty": q["difficulty"],
                "question": q["question"],
                "options": q["options"],
            }
            for q in ASSESSMENT_TECH_QUESTIONS
        ],
    }


@router.get("/assessment")
def get_assessment_state(db: Session = Depends(get_db), user: User = Depends(current_user)):
    draft = db.scalar(
        select(ReadinessAssessment)
        .where(ReadinessAssessment.user_id == user.id)
        .order_by(ReadinessAssessment.id.desc())
    )
    rp = db.scalar(select(ReadinessProfile).where(ReadinessProfile.user_id == user.id))
    return {
        "assessment": {
            "id": draft.id,
            "status": draft.status,
            "current_step": draft.current_step,
            "responses": draft.responses,
            "created_at": draft.created_at.isoformat(),
            "completed_at": draft.completed_at.isoformat() if draft.completed_at else None,
        }
        if draft
        else None,
        "readiness_profile": _readiness_profile_dict(rp),
    }


@router.put("/assessment/progress")
def save_assessment_progress(
    body: AssessmentProgressIn,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    draft = db.scalar(
        select(ReadinessAssessment)
        .where(ReadinessAssessment.user_id == user.id, ReadinessAssessment.status == "in_progress")
        .order_by(ReadinessAssessment.id.desc())
    )
    if not draft:
        draft = ReadinessAssessment(user_id=user.id, status="in_progress")
        db.add(draft)
    draft.current_step = body.current_step
    merged = dict(draft.responses or {})
    merged.update(body.responses or {})
    draft.responses = merged
    db.commit()
    db.refresh(draft)
    return {
        "id": draft.id,
        "status": draft.status,
        "current_step": draft.current_step,
        "responses": draft.responses,
    }


@router.post("/assessment/submit", status_code=201)
def submit_assessment(
    body: AssessmentProgressIn,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    draft = db.scalar(
        select(ReadinessAssessment)
        .where(ReadinessAssessment.user_id == user.id, ReadinessAssessment.status == "in_progress")
        .order_by(ReadinessAssessment.id.desc())
    )
    if not draft:
        draft = ReadinessAssessment(user_id=user.id)
        db.add(draft)
    merged = dict(draft.responses or {})
    merged.update(body.responses or {})
    draft.responses = merged
    draft.current_step = 5
    draft.status = "completed"
    draft.completed_at = datetime.now(timezone.utc)
    db.flush()

    evaluated = evaluate_readiness(merged)
    rp = db.scalar(select(ReadinessProfile).where(ReadinessProfile.user_id == user.id))
    if not rp:
        rp = ReadinessProfile(user_id=user.id, assessment_id=draft.id)
        db.add(rp)
    rp.assessment_id = draft.id
    for k, v in evaluated.items():
        setattr(rp, k, v)

    # Sync non-sensitive profile defaults cleanly
    profile = db.scalar(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    if not profile:
        profile = CandidateProfile(user_id=user.id)
        db.add(profile)
    if merged.get("target_role"):
        profile.target_role = str(merged["target_role"])[:140]
    if merged.get("experience_level") in ("entry", "intermediate", "senior", "staff"):
        profile.experience_level = merged["experience_level"]
    if merged.get("education"):
        profile.education = str(merged["education"])[:200]
    if merged.get("skills"):
        profile.skills = [str(s).strip() for s in merged["skills"] if str(s).strip()][:50]
    if merged.get("preferred_interview_language"):
        profile.preferred_languages = [str(merged["preferred_interview_language"])]
    if merged.get("target_companies"):
        profile.target_companies = [str(c).strip() for c in merged["target_companies"] if str(c).strip()][:20]
    if merged.get("goals"):
        profile.goals = str(merged["goals"])[:2000]
    profile.readiness_completed = True

    db.commit()
    db.refresh(rp)
    audit(db, user.id, "assessment_completed", f"assessment:{draft.id}", f"quiz_score={rp.objective_quiz_score}")
    return {
        "assessment_id": draft.id,
        "readiness_profile": _readiness_profile_dict(rp),
    }


# ---------- Preparation Plan ----------
class PlanGenerateIn(BaseModel):
    duration_days: int = Field(default=7, ge=3, le=14)


class TaskUpdateIn(BaseModel):
    status: str | None = None
    due_date: str | None = None
    notes: str | None = None


def _plan_dict(plan: PreparationPlan | None) -> dict | None:
    if not plan:
        return None
    tasks = plan.tasks or []
    completed = sum(1 for t in tasks if t.status == "completed")
    return {
        "id": plan.id,
        "title": plan.title,
        "goal_summary": plan.goal_summary,
        "duration_days": plan.duration_days,
        "generated_from": plan.generated_from,
        "is_active": plan.is_active,
        "created_at": plan.created_at.isoformat(),
        "completed_tasks": completed,
        "total_tasks": len(tasks),
        "progress_pct": round((completed / len(tasks)) * 100.0, 1) if tasks else 0.0,
        "tasks": [
            {
                "id": t.id,
                "day_number": t.day_number,
                "topic": t.topic,
                "objective": t.objective,
                "recommended_questions": t.recommended_questions,
                "status": t.status,
                "due_date": t.due_date,
                "completed_at": t.completed_at.isoformat() if t.completed_at else None,
                "notes": t.notes,
            }
            for t in tasks
        ],
    }


@router.get("/plan")
def get_preparation_plan(db: Session = Depends(get_db), user: User = Depends(current_user)):
    plan = db.scalar(
        select(PreparationPlan)
        .where(PreparationPlan.user_id == user.id, PreparationPlan.is_active.is_(True))
        .order_by(PreparationPlan.id.desc())
    )
    return {"plan": _plan_dict(plan)}


@router.post("/plan/generate", status_code=201)
def generate_preparation_plan(
    body: PlanGenerateIn,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    plan = build_preparation_plan(db, user, duration_days=body.duration_days)
    audit(db, user.id, "plan_generated", f"plan:{plan.id}", f"days={body.duration_days}")
    return {"plan": _plan_dict(plan)}


@router.patch("/plan/tasks/{task_id}")
def update_preparation_task(
    task_id: int,
    body: TaskUpdateIn,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    task = db.get(PreparationTask, task_id)
    if not task:
        raise HTTPException(404, "Preparation task not found")
    plan = db.get(PreparationPlan, task.plan_id)
    if not plan or plan.user_id != user.id:
        raise HTTPException(404, "Preparation task not found")

    if body.status is not None:
        if body.status not in ("pending", "completed", "skipped", "needs_practice"):
            raise HTTPException(422, "Invalid task status")
        task.status = body.status
        task.completed_at = datetime.now(timezone.utc) if body.status == "completed" else None
    if body.due_date is not None:
        task.due_date = body.due_date.strip()[:30]
    if body.notes is not None:
        task.notes = body.notes.strip()
    db.commit()
    db.refresh(task)
    return {
        "id": task.id,
        "status": task.status,
        "due_date": task.due_date,
        "notes": task.notes,
        "completed_at": task.completed_at.isoformat() if task.completed_at else None,
    }


# ---------- Resumes & Claims ----------
def _claim_dict(c: ResumeClaim) -> dict:
    return {
        "id": c.id,
        "resume_id": c.resume_id,
        "claim_type": c.claim_type,
        "title": c.title,
        "claim_text": c.claim_text,
        "technologies": c.technologies,
        "quantified_impact": c.quantified_impact,
        "practiced_count": c.practiced_count,
        "verified_explained": c.verified_explained,
    }


def _resume_dict(r: ResumeDocument) -> dict:
    return {
        "id": r.id,
        "filename": r.filename,
        "file_size": r.file_size,
        "mime_type": r.mime_type,
        "parsed_skills": r.parsed_skills,
        "parsed_projects": r.parsed_projects,
        "parsed_experience": r.parsed_experience,
        "parsed_education": r.parsed_education,
        "parsed_achievements": r.parsed_achievements,
        "claims": [_claim_dict(c) for c in (r.claims or [])],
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
    structure = extract_resume_structure_and_claims(extracted_text)
    summary = summarize_text(extracted_text, 420)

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
        parsed_projects=structure["parsed_projects"],
        parsed_experience=structure["parsed_experience"],
        parsed_education=structure["parsed_education"],
        parsed_achievements=structure["parsed_achievements"],
        summary=summary,
        is_active=True,
    )
    db.add(doc)
    db.flush()

    for c in structure["claims"]:
        db.add(
            ResumeClaim(
                resume_id=doc.id,
                user_id=user.id,
                claim_type=c["claim_type"],
                title=c["title"],
                claim_text=c["claim_text"],
                technologies=c["technologies"],
                quantified_impact=c["quantified_impact"],
            )
        )

    db.commit()
    db.refresh(doc)
    audit(db, user.id, "resume_uploaded", f"resume:{doc.id}", safe)
    return _resume_dict(doc)


@router.get("/claims")
def list_resume_claims(db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(
        select(ResumeClaim).where(ResumeClaim.user_id == user.id).order_by(ResumeClaim.id.desc())
    ).all()
    return [_claim_dict(c) for c in rows]


class ClaimPatchIn(BaseModel):
    title: str | None = None
    claim_text: str | None = None
    technologies: list[str] | None = None
    quantified_impact: str | None = None
    verified_explained: bool | None = None


@router.patch("/claims/{claim_id}")
def update_resume_claim(
    claim_id: int,
    body: ClaimPatchIn,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    claim = db.get(ResumeClaim, claim_id)
    if not claim or claim.user_id != user.id:
        raise HTTPException(404, "Resume claim not found")
    if body.title is not None:
        claim.title = body.title.strip()[:200]
    if body.claim_text is not None:
        claim.claim_text = body.claim_text.strip()
    if body.technologies is not None:
        claim.technologies = [t.strip() for t in body.technologies if t.strip()]
    if body.quantified_impact is not None:
        claim.quantified_impact = body.quantified_impact.strip()[:255]
    if body.verified_explained is not None:
        claim.verified_explained = body.verified_explained
    db.commit()
    db.refresh(claim)
    return _claim_dict(claim)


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
    if body.category not in (
        "technical",
        "behavioral",
        "system_design",
        "communication",
        "dsa",
        "project_deep_dive",
        "resume_based",
        "stress",
        "rapid_fire",
    ):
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
