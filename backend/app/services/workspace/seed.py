"""Idempotent seeding of starter question bank items, settings, and dev-only demo accounts."""
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.core.config import get_settings, is_demo_auth_enabled
from app.core.security import hash_password
from app.models.entities import AppSetting, QuestionBankItem, User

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
        "question_text": "Explain how you would index and paginate an audit-log or experiment-results table with millions of rows without degrading write throughput.",
        "expected_points": ["composite indexes", "keyset pagination", "offset drawbacks", "write amplification"],
        "tags": ["PostgreSQL", "SQL", "Performance"],
    },
    {
        "topic": "ASR",
        "difficulty": "intermediate",
        "category": "technical",
        "question_text": "When comparing two speech-to-text models on an evaluation dataset, why is mean WER alone insufficient for deciding a rollout?",
        "expected_points": ["variance/confidence intervals", "latency regressions", "failure rate", "slice analysis (noise/accents)"],
        "tags": ["ASR", "Whisper", "Vosk", "Testing"],
    },
    {
        "topic": "Audio Analysis",
        "difficulty": "intermediate",
        "category": "technical",
        "question_text": "How do clipping, low SNR, and packet dropouts affect automatic speech recognition accuracy, and how would you detect them pre-transcription?",
        "expected_points": ["full-scale clipping threshold", "SNR percentile heuristic", "digital zero runs", "VAD filtering"],
        "tags": ["Audio Analysis", "Signal Processing", "ASR"],
    },
    {
        "topic": "LLM",
        "difficulty": "intermediate",
        "category": "technical",
        "question_text": "How do you enforce structured, grounded outputs from an LLM in production and handle malformed JSON or rate-limit errors?",
        "expected_points": ["Pydantic schema validation", "exponential backoff on 429/5xx", "grounding constraints", "fallback behavior"],
        "tags": ["LLM", "RAG", "Python"],
    },
    {
        "topic": "React",
        "difficulty": "intermediate",
        "category": "technical",
        "question_text": "Describe how you structure client-side state, optimistic updates, and error boundaries in a Next.js App Router dashboard.",
        "expected_points": ["Server vs Client Components", "centralized API client", "loading skeletons", "error recovery"],
        "tags": ["React", "Next.js", "TypeScript"],
    },
    {
        "topic": "Testing",
        "difficulty": "easy",
        "category": "technical",
        "question_text": "What is the difference between unit, integration, and regression tests for ML/speech pipelines, and how do you avoid flaky assertions?",
        "expected_points": ["deterministic seeds", "mocked external HTTP", "frozen dataset snapshots", "paired bootstrap CI"],
        "tags": ["Testing", "Pytest", "CI/CD"],
    },
    {
        "topic": "Distributed Systems",
        "difficulty": "hard",
        "category": "system_design",
        "question_text": "Walk through how you guarantee reproducible model benchmarks when datasets, model configs, and codebases evolve concurrently.",
        "expected_points": ["dataset versioning", "immutable config snapshots", "content hashes (SHA-256)", "audit trail"],
        "tags": ["Distributed Systems", "System Design", "MLOps"],
    },
    {
        "topic": "Communication",
        "difficulty": "easy",
        "category": "behavioral",
        "question_text": "Tell me about a time you uncovered a subtle production bug right before a release. How did you diagnose and communicate the trade-offs?",
        "expected_points": ["STAR structure", "root-cause isolation", "stakeholder communication", "preventative follow-up"],
        "tags": ["Communication", "Behavioral"],
    },
    {
        "topic": "Communication",
        "difficulty": "intermediate",
        "category": "behavioral",
        "question_text": "Describe a disagreement with a teammate over an architectural decision. How did you evaluate options and reach alignment?",
        "expected_points": ["objective criteria", "active listening", "measurable prototype/benchmark", "outcome"],
        "tags": ["Communication", "Leadership"],
    },
    {
        "topic": "Docker",
        "difficulty": "easy",
        "category": "technical",
        "question_text": "How do you optimize multi-stage Docker builds and health checks for a Python FastAPI + PostgreSQL stack?",
        "expected_points": ["layer caching", "slim base images", "pg_isready healthcheck", "non-root execution"],
        "tags": ["Docker", "PostgreSQL", "CI/CD"],
    },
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
    for key, val, desc in DEFAULT_SETTINGS:
        if not db.scalar(select(AppSetting).where(AppSetting.key == key)):
            db.add(AppSetting(key=key, value=val, description=desc))
    db.commit()
    seed_demo_users(db)
