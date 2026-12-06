"""Conversational AI interviewer endpoints (stateless). The TypeScript server owns the session state and
sends everything a decision needs on every call. Contract: docs/AI_SERVICE_CONTRACT.md#interviewer."""
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.services.interviewer.engine import build_plan, build_report, next_turn

router = APIRouter(prefix="/v1/interviewer", tags=["interviewer"])


class ClaimIn(BaseModel):
    claim_type: str = "project"
    title: str = ""
    claim_text: str = ""
    technologies: list[str] = []


class CandidateIn(BaseModel):
    name: str = ""
    target_role: str = ""
    experience_level: str = ""
    years_experience: float = 0
    education: str = ""
    education_items: list[str] = []
    skills: list[str] = []
    projects: list[str] = []
    experience: list[str] = []
    achievements: list[str] = []
    goals: str = ""
    interests: list[str] = []
    focus_skills: list[str] = []
    claims: list[ClaimIn] = []
    resume_summary: str = ""
    resume_text: str = Field(default="", max_length=60_000)
    weak_topics: list[str] = []
    previous_avg_score: float | None = None
    # Optional target job (structured JD fields + skills the candidate's resume/profile does not show).
    job: dict = {}


class ConfigIn(BaseModel):
    interview_type: Literal["hr", "technical", "behavioral", "project", "mixed"] = "mixed"
    difficulty: Literal["beginner", "intermediate", "advanced"] = "intermediate"
    duration_minutes: int = Field(default=15, ge=5, le=60)


class BankItem(BaseModel):
    topic: str = "General"
    difficulty: str = "intermediate"
    category: str = "technical"
    question_text: str
    expected_points: list[str] = []
    tags: list[str] = []


class PlanIn(BaseModel):
    candidate: CandidateIn
    config: ConfigIn = ConfigIn()
    question_bank: list[BankItem] = []


class TopicIn(BaseModel):
    id: str = ""
    title: str = ""
    kind: str = "technical"
    grounded_in: str = ""
    source: str = "role"
    opening_question: str = ""
    variants: dict[str, str] = {}
    expected_concepts: list[str] = []
    max_followups: int = Field(default=1, ge=0, le=4)


class HistoryItem(BaseModel):
    role: Literal["interviewer", "candidate"]
    text: str = ""
    kind: str = ""


class NextIn(BaseModel):
    target_role: str = ""
    interview_type: str = "mixed"
    topics: list[TopicIn]
    closing: str = ""
    history: list[HistoryItem] = []
    current_topic_index: int = Field(default=0, ge=0)
    followups_on_topic: int = Field(default=0, ge=0)
    difficulty_level: int = Field(default=2, ge=1, le=3)
    current_question: str = ""
    current_kind: str = "question"
    followup_expected: list[str] = []
    candidate_answer: str = Field(default="", max_length=20_000)
    request: Literal["answer", "skip"] = "answer"
    consecutive_empty: int = Field(default=0, ge=0)
    elapsed_s: float = Field(default=0, ge=0)
    duration_minutes: int = Field(default=15, ge=1, le=120)


class Exchange(BaseModel):
    question: str = ""
    topic: str = ""
    kind: str = ""
    answer: str = ""
    analysis: dict | None = None
    delivery: dict | None = None


class ReportIn(BaseModel):
    target_role: str = ""
    interview_type: str = ""
    exchanges: list[Exchange] = []


@router.post("/plan")
def plan(body: PlanIn):
    cand = body.candidate.model_dump()
    cand["claims"] = [c.model_dump() for c in body.candidate.claims]
    return build_plan(cand, body.config.model_dump(), [q.model_dump() for q in body.question_bank])


@router.post("/next")
def next_(body: NextIn):
    d = body.model_dump()
    return next_turn(d)


@router.post("/report")
def report(body: ReportIn):
    return build_report(body.model_dump())
