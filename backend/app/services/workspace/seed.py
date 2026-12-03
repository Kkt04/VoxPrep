"""Idempotent seeding of starter questions across all modes, prompt versions, settings, and dev demo accounts."""
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.core.config import get_settings, is_demo_auth_enabled
from app.core.security import hash_password
from app.models.entities import AppSetting, PromptVersion, QuestionBankItem, User

DEMO_ACCOUNTS = [
    ("candidate@voxprep.local", "Alex Rivera", "candidate"),
    ("reviewer@voxprep.local", "Jordan Chen", "reviewer"),
    ("admin@voxprep.local", "Morgan Patel", "admin"),
]

STARTER_QUESTIONS = [
    {
        "topic": "System Design",
        "difficulty": "intermediate",
        "category": "system_design",
        "question_text": "Design a low-latency audio ingestion and transcription pipeline that handles spikes of 5,000 concurrent interview streams.",
        "expected_points": ["chunked streaming", "backpressure/queues", "worker autoscaling", "idempotent storage", "observability"],
        "tags": ["System Design", "Microservices", "ASR", "Observability"],
    },
    {
        "topic": "FastAPI",
        "difficulty": "intermediate",
        "category": "technical",
        "question_text": "How do you prevent blocking the FastAPI event loop when running CPU-bound audio analysis or synchronous SQLAlchemy queries?",
        "expected_points": ["async vs sync endpoints", "threadpool execution", "background workers", "connection pooling"],
        "tags": ["FastAPI", "Python", "SQLAlchemy"],
    },
    {
        "topic": "PostgreSQL",
        "difficulty": "intermediate",
        "category": "technical",
        "question_text": "What is a database index in PostgreSQL, and what trade-offs does adding indexes introduce for write-heavy workloads?",
        "expected_points": ["B-tree lookup speedup", "storage overhead", "write amplification on insert/update", "index selectivity"],
        "tags": ["PostgreSQL", "SQL", "Performance"],
    },
    {
        "topic": "DSA",
        "difficulty": "intermediate",
        "category": "dsa",
        "question_text": "Given a stream of timestamped speech events, how would you efficiently merge overlapping speech intervals and compute time/space complexity?",
        "expected_points": ["sort by start time", "O(n log n) time", "O(n) output space", "edge cases empty/single interval"],
        "tags": ["DSA", "Algorithms", "Python"],
    },
    {
        "topic": "DSA",
        "difficulty": "easy",
        "category": "dsa",
        "question_text": "How do you find the top-k most frequent filler words in a transcript stream, and when is a min-heap preferable to sorting?",
        "expected_points": ["hash map frequency count", "O(n log k) min-heap", "memory bounds", "tie breaking"],
        "tags": ["DSA", "Algorithms", "NLP"],
    },
    {
        "topic": "ASR",
        "difficulty": "intermediate",
        "category": "technical",
        "question_text": "When comparing two speech-to-text models on an evaluation dataset, why is mean WER alone insufficient for deciding a rollout?",
        "expected_points": ["confidence intervals", "latency regressions", "failure rate", "noise/accent slices"],
        "tags": ["ASR", "Whisper", "Vosk", "Testing"],
    },
    {
        "topic": "Audio Analysis",
        "difficulty": "intermediate",
        "category": "technical",
        "question_text": "How do clipping, low SNR, and packet dropouts affect automatic speech recognition accuracy, and how do you detect them pre-transcription?",
        "expected_points": ["full-scale clipping threshold", "SNR percentile heuristic", "digital zero runs", "VAD filtering"],
        "tags": ["Audio Analysis", "Signal Processing", "ASR"],
    },
    {
        "topic": "Project Architecture",
        "difficulty": "intermediate",
        "category": "project_deep_dive",
        "question_text": "Walk through the hardest architectural decision in your most recent engineering project. What alternatives did you reject and why?",
        "expected_points": ["problem constraints", "evaluated alternatives", "trade-offs", "measurable result"],
        "tags": ["Project Architecture", "System Design", "Leadership"],
    },
    {
        "topic": "Resume Verification",
        "difficulty": "intermediate",
        "category": "resume_based",
        "question_text": "Pick a performance or reliability improvement you led. How did you establish the baseline, isolate the bottleneck, and verify the gain?",
        "expected_points": ["baseline metric", "profiling/root cause", "implementation trade-off", "verified improvement"],
        "tags": ["Resume Verification", "Observability", "Performance"],
    },
    {
        "topic": "Incident Response",
        "difficulty": "hard",
        "category": "stress",
        "question_text": "Your transcription service p99 latency just tripled in production while WER spiked on mobile uploads. You have 5 minutes to triage—what do you check first?",
        "expected_points": ["sample rate/codec check", "worker queue depth", "model fallback/circuit breaker", "rollback criteria"],
        "tags": ["Observability", "System Design", "Stress"],
    },
    {
        "topic": "Core Fundamentals",
        "difficulty": "easy",
        "category": "rapid_fire",
        "question_text": "In 60 seconds: explain the difference between authentication and authorization, and why HTTP 401 vs 403 matters.",
        "expected_points": ["401 unauthenticated identity", "403 forbidden permissions", "JWT/session verification", "server-side enforcement"],
        "tags": ["REST API", "FastAPI", "Security"],
    },
    {
        "topic": "Communication",
        "difficulty": "easy",
        "category": "behavioral",
        "question_text": "Tell me about a time you uncovered a subtle production bug right before a release. Use Situation, Task, Action, and Result.",
        "expected_points": ["situation context", "task ownership", "concrete action", "measurable result"],
        "tags": ["Communication", "Behavioral", "STAR"],
    },
    {
        "topic": "Communication",
        "difficulty": "intermediate",
        "category": "behavioral",
        "question_text": "Describe a disagreement with a teammate over an architectural decision. How did you evaluate options and reach alignment?",
        "expected_points": ["situation context", "objective criteria", "collaborative action", "measurable result"],
        "tags": ["Communication", "Leadership", "STAR"],
    },
    {
        "topic": "React",
        "difficulty": "intermediate",
        "category": "technical",
        "question_text": "Describe how you structure client-side API clients, loading states, and session expiration handling in a Next.js App Router dashboard.",
        "expected_points": ["centralized API client", "401 token cleanup", "loading skeletons", "error recovery"],
        "tags": ["React", "Next.js", "TypeScript"],
    },
]

DEFAULT_PROMPTS = [
    (
        "question_generation",
        "v2.0",
        "You are an expert technical interview panelist. Generate non-duplicate questions strictly matching each requested interview_mode and grounded in provided resume claims or JD requirements. Never invent resume experience.",
    ),
    (
        "answer_evaluation",
        "v2.0",
        "You are an evidence-based interview evaluator. Grade strictly from the candidate's actual answer. Quote verbatim phrases in transcript_evidence. Never mark a concept missing if it appears in the answer. Keep technical_score independent from communication_score.",
    ),
    (
        "report_synthesis",
        "v2.0",
        "You are an interview evaluation panel lead. Summarize actual turn scores and evidence into an executive report without fabricating skills or results.",
    ),
]

DEFAULT_SETTINGS = [
    ("max_upload_mb", {"value": 25}, "Maximum audio/resume upload size in megabytes"),
    ("default_question_count", {"value": 5}, "Default number of questions generated per mock interview"),
    ("allow_heuristic_fallback", {"value": True}, "Allow deterministic evaluation fallback when Groq is not configured"),
    ("retention_days", {"value": 90}, "Default retention window for interview recordings and audit exports"),
]


def seed_demo_users(db: Session) -> list[str]:
    """Seed local development demo accounts only when APP_ENV is non-prod and ENABLE_DEMO_AUTH=1."""
    try:
        s = get_settings()
    except RuntimeError:
        return []
    if not is_demo_auth_enabled(s):
        return []
    created_or_ready: list[str] = []
    pw_hash = hash_password(s.demo_user_password)
    for email, name, role in DEMO_ACCOUNTS:
        existing = db.scalar(select(User).where(User.email == email))
        if existing:
            existing.role = role
            existing.is_active = True
            existing.password_hash = pw_hash
        else:
            db.add(User(email=email, name=name, password_hash=pw_hash, role=role, is_active=True))
        created_or_ready.append(email)
    db.commit()
    return created_or_ready


def seed_defaults(db: Session) -> None:
    if not db.scalar(select(QuestionBankItem.id).limit(1)):
        for item in STARTER_QUESTIONS:
            db.add(QuestionBankItem(**item, source="system"))
    for name, ver, sys_p in DEFAULT_PROMPTS:
        if not db.scalar(select(PromptVersion).where(PromptVersion.name == name, PromptVersion.version == ver)):
            db.add(PromptVersion(name=name, version=ver, system_prompt=sys_p, is_active=True))
    for key, val, desc in DEFAULT_SETTINGS:
        if not db.scalar(select(AppSetting).where(AppSetting.key == key)):
            db.add(AppSetting(key=key, value=val, description=desc))
    db.commit()
    seed_demo_users(db)
