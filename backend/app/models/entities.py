from datetime import datetime, timezone
from sqlalchemy import (JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text,
                        UniqueConstraint, Index)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.core.db import Base


def now():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(20), default="candidate")  # candidate|reviewer|admin
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(80), index=True)
    resource: Mapped[str] = mapped_column(String(120), default="")
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Dataset(Base):
    __tablename__ = "datasets"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[int] = mapped_column(Integer, default=1)  # bumped on every sample add
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    samples = relationship("DatasetSample", back_populates="dataset")


class DatasetSample(Base):
    __tablename__ = "dataset_samples"
    __table_args__ = (UniqueConstraint("dataset_id", "sha256", name="uq_sample_hash"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    dataset_id: Mapped[int] = mapped_column(ForeignKey("datasets.id"), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    path: Mapped[str] = mapped_column(String(500))
    sha256: Mapped[str] = mapped_column(String(64))
    duration_s: Mapped[float] = mapped_column(Float)
    sample_rate: Mapped[int] = mapped_column(Integer)
    channels: Mapped[int] = mapped_column(Integer)
    file_size: Mapped[int] = mapped_column(Integer)
    language: Mapped[str] = mapped_column(String(16), default="")
    condition: Mapped[str] = mapped_column(String(60), default="")
    reference_text: Mapped[str | None] = mapped_column(Text, nullable=True)  # human-verified only
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    dataset = relationship("Dataset", back_populates="samples")


class ModelRecord(Base):
    __tablename__ = "models"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    provider: Mapped[str] = mapped_column(String(40))  # faster_whisper | vosk | mock
    kind: Mapped[str] = mapped_column(String(10), default="asr")
    versions = relationship("ModelVersion", back_populates="model")


class ModelVersion(Base):
    __tablename__ = "model_versions"
    __table_args__ = (UniqueConstraint("model_id", "version", name="uq_model_version"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    model_id: Mapped[int] = mapped_column(ForeignKey("models.id"), index=True)
    version: Mapped[str] = mapped_column(String(60))
    config: Mapped[dict] = mapped_column(JSON, default=dict)
    is_baseline: Mapped[bool] = mapped_column(Boolean, default=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    model = relationship("ModelRecord", back_populates="versions")


class Experiment(Base):
    __tablename__ = "experiments"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    dataset_id: Mapped[int] = mapped_column(ForeignKey("datasets.id"), index=True)
    dataset_version: Mapped[int] = mapped_column(Integer)
    model_a_version_id: Mapped[int] = mapped_column(ForeignKey("model_versions.id"))
    model_b_version_id: Mapped[int | None] = mapped_column(ForeignKey("model_versions.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="created")
    config: Mapped[dict] = mapped_column(JSON, default=dict)  # frozen snapshot -> reproducibility
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ExperimentResult(Base):
    __tablename__ = "experiment_results"
    __table_args__ = (Index("ix_result_exp_ver", "experiment_id", "model_version_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    experiment_id: Mapped[int] = mapped_column(ForeignKey("experiments.id"), index=True)
    sample_id: Mapped[int] = mapped_column(ForeignKey("dataset_samples.id"))
    model_version_id: Mapped[int] = mapped_column(ForeignKey("model_versions.id"))
    hypothesis: Mapped[str] = mapped_column(Text, default="")
    reference: Mapped[str | None] = mapped_column(Text, nullable=True)
    wer: Mapped[float | None] = mapped_column(Float, nullable=True)
    cer: Mapped[float | None] = mapped_column(Float, nullable=True)
    latency_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    failed: Mapped[bool] = mapped_column(Boolean, default=False)
    error: Mapped[str] = mapped_column(Text, default="")


class Annotation(Base):
    __tablename__ = "annotations"
    id: Mapped[int] = mapped_column(primary_key=True)
    sample_id: Mapped[int] = mapped_column(ForeignKey("dataset_samples.id"), index=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    label: Mapped[str] = mapped_column(String(60))
    start_s: Mapped[float] = mapped_column(Float)
    end_s: Mapped[float] = mapped_column(Float)
    comment: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending|approved|rejected
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class RegressionReport(Base):
    __tablename__ = "regression_reports"
    id: Mapped[int] = mapped_column(primary_key=True)
    dataset_id: Mapped[int] = mapped_column(ForeignKey("datasets.id"), index=True)
    baseline_version_id: Mapped[int] = mapped_column(ForeignKey("model_versions.id"))
    candidate_version_id: Mapped[int] = mapped_column(ForeignKey("model_versions.id"))
    metrics: Mapped[dict] = mapped_column(JSON, default=dict)
    is_regression: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CandidateProfile(Base):
    __tablename__ = "candidate_profiles"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    headline: Mapped[str] = mapped_column(String(200), default="")
    target_role: Mapped[str] = mapped_column(String(140), default="")
    experience_level: Mapped[str] = mapped_column(String(40), default="intermediate")
    years_experience: Mapped[float] = mapped_column(Float, default=0.0)
    education: Mapped[str] = mapped_column(String(200), default="")
    location: Mapped[str] = mapped_column(String(120), default="")
    bio: Mapped[str] = mapped_column(Text, default="")
    skills: Mapped[list] = mapped_column(JSON, default=list)
    preferred_topics: Mapped[list] = mapped_column(JSON, default=list)
    preferred_languages: Mapped[list] = mapped_column(JSON, default=list)
    target_companies: Mapped[list] = mapped_column(JSON, default=list)
    goals: Mapped[str] = mapped_column(Text, default="")
    readiness_completed: Mapped[bool] = mapped_column(Boolean, default=False)
    github_url: Mapped[str] = mapped_column(String(255), default="")
    linkedin_url: Mapped[str] = mapped_column(String(255), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class ResumeDocument(Base):
    __tablename__ = "resume_documents"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    storage_path: Mapped[str] = mapped_column(String(500))
    file_size: Mapped[int] = mapped_column(Integer)
    mime_type: Mapped[str] = mapped_column(String(120), default="application/octet-stream")
    extracted_text: Mapped[str] = mapped_column(Text, default="")
    parsed_skills: Mapped[list] = mapped_column(JSON, default=list)
    parsed_projects: Mapped[list] = mapped_column(JSON, default=list)
    parsed_experience: Mapped[list] = mapped_column(JSON, default=list)
    parsed_education: Mapped[list] = mapped_column(JSON, default=list)
    parsed_achievements: Mapped[list] = mapped_column(JSON, default=list)
    summary: Mapped[str] = mapped_column(Text, default="")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    claims = relationship("ResumeClaim", back_populates="resume", cascade="all, delete-orphan")


class ResumeClaim(Base):
    __tablename__ = "resume_claims"
    id: Mapped[int] = mapped_column(primary_key=True)
    resume_id: Mapped[int] = mapped_column(ForeignKey("resume_documents.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    claim_type: Mapped[str] = mapped_column(String(40), default="project")  # project|experience|achievement|education
    title: Mapped[str] = mapped_column(String(200), default="")
    claim_text: Mapped[str] = mapped_column(Text)
    technologies: Mapped[list] = mapped_column(JSON, default=list)
    quantified_impact: Mapped[str] = mapped_column(String(255), default="")
    practiced_count: Mapped[int] = mapped_column(Integer, default=0)
    verified_explained: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    resume = relationship("ResumeDocument", back_populates="claims")


class JobDescription(Base):
    __tablename__ = "job_descriptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(180))
    company: Mapped[str] = mapped_column(String(140), default="")
    raw_text: Mapped[str] = mapped_column(Text)
    extracted_skills: Mapped[list] = mapped_column(JSON, default=list)
    key_requirements: Mapped[list] = mapped_column(JSON, default=list)
    matched_skills: Mapped[list] = mapped_column(JSON, default=list)
    missing_skills: Mapped[list] = mapped_column(JSON, default=list)
    match_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    analysis_summary: Mapped[str] = mapped_column(Text, default="")
    analysis_mode: Mapped[str] = mapped_column(String(40), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class QuestionBankItem(Base):
    __tablename__ = "question_bank"
    id: Mapped[int] = mapped_column(primary_key=True)
    topic: Mapped[str] = mapped_column(String(120), index=True)
    difficulty: Mapped[str] = mapped_column(String(30), default="intermediate", index=True)
    category: Mapped[str] = mapped_column(String(40), default="technical", index=True)
    question_text: Mapped[str] = mapped_column(Text)
    expected_points: Mapped[list] = mapped_column(JSON, default=list)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    source: Mapped[str] = mapped_column(String(30), default="system")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class InterviewSession(Base):
    __tablename__ = "interview_sessions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    target_role: Mapped[str] = mapped_column(String(140), default="Software Engineer")
    difficulty: Mapped[str] = mapped_column(String(30), default="intermediate")
    status: Mapped[str] = mapped_column(String(30), default="in_progress", index=True)
    modes: Mapped[list] = mapped_column(JSON, default=list)  # [{"mode": "technical", "count": 3, "duration_minutes": 15}, ...]
    interviewer_persona: Mapped[str] = mapped_column(String(60), default="structured_panel")
    interview_language: Mapped[str] = mapped_column(String(40), default="English")
    planned_duration_minutes: Mapped[int] = mapped_column(Integer, default=20)
    rubric_version: Mapped[str] = mapped_column(String(40), default="v2.0")
    prompt_version: Mapped[str] = mapped_column(String(40), default="v2.0")
    resume_id: Mapped[int | None] = mapped_column(ForeignKey("resume_documents.id"), nullable=True)
    job_description_id: Mapped[int | None] = mapped_column(ForeignKey("job_descriptions.id"), nullable=True)
    evaluation_mode: Mapped[str] = mapped_column(String(40), default="pending")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_s: Mapped[float] = mapped_column(Float, default=0.0)
    overall_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    technical_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    communication_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    report_summary: Mapped[str] = mapped_column(Text, default="")
    strengths: Mapped[list] = mapped_column(JSON, default=list)
    improvements: Mapped[list] = mapped_column(JSON, default=list)
    recommended_topics: Mapped[list] = mapped_column(JSON, default=list)
    skill_scores: Mapped[dict] = mapped_column(JSON, default=dict)
    turns = relationship("InterviewTurn", back_populates="session", order_by="InterviewTurn.turn_index", cascade="all, delete-orphan")


class InterviewTurn(Base):
    __tablename__ = "interview_turns"
    id: Mapped[int] = mapped_column(primary_key=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("interview_sessions.id"), index=True)
    turn_index: Mapped[int] = mapped_column(Integer)
    is_followup: Mapped[bool] = mapped_column(Boolean, default=False)
    parent_turn_id: Mapped[int | None] = mapped_column(ForeignKey("interview_turns.id"), nullable=True)
    interview_mode: Mapped[str] = mapped_column(String(40), default="technical")
    question_text: Mapped[str] = mapped_column(Text)
    topic: Mapped[str] = mapped_column(String(120), default="General")
    difficulty: Mapped[str] = mapped_column(String(30), default="intermediate")
    grounded_in: Mapped[str] = mapped_column(String(255), default="")
    expected_concepts: Mapped[list] = mapped_column(JSON, default=list)
    answer_text: Mapped[str] = mapped_column(Text, default="")
    audio_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    audio_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    audio_duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    transcript_text: Mapped[str] = mapped_column(Text, default="")
    reference_transcript: Mapped[str | None] = mapped_column(Text, nullable=True)
    asr_provider: Mapped[str] = mapped_column(String(40), default="")
    wer: Mapped[float | None] = mapped_column(Float, nullable=True)
    cer: Mapped[float | None] = mapped_column(Float, nullable=True)
    speaking_rate_wpm: Mapped[float | None] = mapped_column(Float, nullable=True)
    speech_duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    silence_duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    filler_count: Mapped[int] = mapped_column(Integer, default=0)
    filler_words: Mapped[dict] = mapped_column(JSON, default=dict)
    repeated_phrases: Mapped[dict] = mapped_column(JSON, default=dict)
    avg_pause_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    audio_quality_status: Mapped[str] = mapped_column(String(20), default="unknown")
    audio_analysis: Mapped[dict] = mapped_column(JSON, default=dict)
    word_timestamps: Mapped[list] = mapped_column(JSON, default=list)
    technical_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    communication_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    overall_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    rubric_scores: Mapped[dict] = mapped_column(JSON, default=dict)
    correct_concepts: Mapped[list] = mapped_column(JSON, default=list)
    missing_concepts: Mapped[list] = mapped_column(JSON, default=list)
    incorrect_statements: Mapped[list] = mapped_column(JSON, default=list)
    explanation_gap: Mapped[str] = mapped_column(Text, default="")
    transcript_evidence: Mapped[list] = mapped_column(JSON, default=list)
    suggested_answer: Mapped[str] = mapped_column(Text, default="")
    feedback: Mapped[str] = mapped_column(Text, default="")
    prompt_version: Mapped[str] = mapped_column(String(40), default="v2.0")
    model_identifier: Mapped[str] = mapped_column(String(80), default="")
    evaluation_mode: Mapped[str] = mapped_column(String(40), default="pending")
    human_review_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    human_reviewer_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    human_review_comment: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    session = relationship("InterviewSession", back_populates="turns")


class QAAssignment(Base):
    __tablename__ = "qa_assignments"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    dataset_id: Mapped[int] = mapped_column(ForeignKey("datasets.id"), index=True)
    assignee_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    assigned_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(30), default="open")  # open|in_review|completed
    priority: Mapped[str] = mapped_column(String(20), default="medium")  # low|medium|high
    due_date: Mapped[str | None] = mapped_column(String(40), nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class AppSetting(Base):
    __tablename__ = "app_settings"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    value: Mapped[dict] = mapped_column(JSON, default=dict)
    description: Mapped[str] = mapped_column(Text, default="")
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class ReadinessAssessment(Base):
    __tablename__ = "readiness_assessments"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    status: Mapped[str] = mapped_column(String(30), default="in_progress")  # in_progress|completed
    current_step: Mapped[int] = mapped_column(Integer, default=1)
    responses: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ReadinessProfile(Base):
    __tablename__ = "readiness_profiles"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    assessment_id: Mapped[int] = mapped_column(ForeignKey("readiness_assessments.id"), index=True)
    self_reported_skills: Mapped[list] = mapped_column(JSON, default=list)
    confidence_map: Mapped[dict] = mapped_column(JSON, default=dict)
    objective_quiz_score: Mapped[float] = mapped_column(Float, default=0.0)
    strongest_areas: Mapped[list] = mapped_column(JSON, default=list)
    knowledge_gaps: Mapped[list] = mapped_column(JSON, default=list)
    communication_strengths: Mapped[list] = mapped_column(JSON, default=list)
    improvement_areas: Mapped[list] = mapped_column(JSON, default=list)
    recommended_difficulty: Mapped[str] = mapped_column(String(30), default="intermediate")
    suggested_modes: Mapped[list] = mapped_column(JSON, default=list)
    recommended_topics: Mapped[list] = mapped_column(JSON, default=list)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class PreparationPlan(Base):
    __tablename__ = "preparation_plans"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    goal_summary: Mapped[str] = mapped_column(Text, default="")
    duration_days: Mapped[int] = mapped_column(Integer, default=7)
    generated_from: Mapped[dict] = mapped_column(JSON, default=dict)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    tasks = relationship("PreparationTask", back_populates="plan", order_by="PreparationTask.day_number", cascade="all, delete-orphan")


class PreparationTask(Base):
    __tablename__ = "preparation_tasks"
    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("preparation_plans.id"), index=True)
    day_number: Mapped[int] = mapped_column(Integer)
    topic: Mapped[str] = mapped_column(String(120))
    objective: Mapped[str] = mapped_column(Text)
    recommended_questions: Mapped[list] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(30), default="pending")  # pending|completed|skipped|needs_practice
    due_date: Mapped[str] = mapped_column(String(30), default="")
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    plan = relationship("PreparationPlan", back_populates="tasks")


class InterviewBookmark(Base):
    __tablename__ = "interview_bookmarks"
    __table_args__ = (UniqueConstraint("user_id", "turn_id", name="uq_user_turn_bookmark"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("interview_sessions.id"), index=True)
    turn_id: Mapped[int] = mapped_column(ForeignKey("interview_turns.id"), index=True)
    label: Mapped[str] = mapped_column(String(120), default="Key Answer")
    needs_revision: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class InterviewNote(Base):
    __tablename__ = "interview_notes"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("interview_sessions.id"), index=True)
    turn_id: Mapped[int] = mapped_column(ForeignKey("interview_turns.id"), index=True)
    timestamp_s: Mapped[float] = mapped_column(Float, default=0.0)
    note_text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class PromptVersion(Base):
    __tablename__ = "prompt_versions"
    __table_args__ = (UniqueConstraint("name", "version", name="uq_prompt_name_ver"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), index=True)  # question_generation | answer_evaluation | report_synthesis
    version: Mapped[str] = mapped_column(String(40))
    system_prompt: Mapped[str] = mapped_column(Text)
    model_identifier: Mapped[str] = mapped_column(String(80), default="configured_groq_or_heuristic")
    config: Mapped[dict] = mapped_column(JSON, default=dict)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class InterviewerQATest(Base):
    __tablename__ = "interviewer_qa_tests"
    id: Mapped[int] = mapped_column(primary_key=True)
    prompt_version_id: Mapped[int | None] = mapped_column(ForeignKey("prompt_versions.id"), nullable=True, index=True)
    test_name: Mapped[str] = mapped_column(String(160))
    input_payload: Mapped[dict] = mapped_column(JSON, default=dict)
    generated_output: Mapped[dict] = mapped_column(JSON, default=dict)
    checks: Mapped[dict] = mapped_column(JSON, default=dict)
    passed: Mapped[bool] = mapped_column(Boolean, default=False)
    latency_ms: Mapped[float] = mapped_column(Float, default=0.0)
    failure_reason: Mapped[str] = mapped_column(Text, default="")
    executed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class BlindEvaluation(Base):
    __tablename__ = "blind_evaluations"
    id: Mapped[int] = mapped_column(primary_key=True)
    experiment_id: Mapped[int] = mapped_column(ForeignKey("experiments.id"), index=True)
    sample_id: Mapped[int] = mapped_column(ForeignKey("dataset_samples.id"), index=True)
    reviewer_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    preferred_choice: Mapped[str] = mapped_column(String(20))  # A|B|tie|neither
    mapping: Mapped[dict] = mapped_column(JSON, default=dict)  # {"A": model_version_id, "B": model_version_id}
    correctness_a: Mapped[int] = mapped_column(Integer, default=3)
    correctness_b: Mapped[int] = mapped_column(Integer, default=3)
    intelligibility_a: Mapped[int] = mapped_column(Integer, default=3)
    intelligibility_b: Mapped[int] = mapped_column(Integer, default=3)
    missing_words_note: Mapped[str] = mapped_column(Text, default="")
    comment: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
