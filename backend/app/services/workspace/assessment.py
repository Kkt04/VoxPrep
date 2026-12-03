"""Candidate Readiness Assessment & Personalized 7-Day Preparation Planner."""
from datetime import datetime, timedelta, timezone
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.entities import (
    InterviewSession,
    InterviewTurn,
    JobDescription,
    PreparationPlan,
    PreparationTask,
    QuestionBankItem,
    ReadinessProfile,
    ResumeDocument,
    User,
)

ASSESSMENT_TECH_QUESTIONS = [
    {
        "id": "q_db_index",
        "topic": "PostgreSQL",
        "difficulty": "intermediate",
        "question": "When adding a composite B-tree index (col_a, col_b) in PostgreSQL, what is the primary trade-off?",
        "options": [
            {"id": "a", "text": "Faster read lookups on (col_a) and (col_a, col_b), at the cost of extra disk space and slower INSERT/UPDATE/DELETE writes."},
            {"id": "b", "text": "It speeds up all queries on col_b alone with zero write overhead."},
            {"id": "c", "text": "It replaces primary keys and disables foreign key checks."},
            {"id": "d", "text": "It only applies to JSONB columns and slows down SELECT queries."},
        ],
        "correct_option": "a",
    },
    {
        "id": "q_api_async",
        "topic": "FastAPI",
        "difficulty": "intermediate",
        "question": "In FastAPI, what happens if an `async def` route executes a long CPU-bound or blocking synchronous call directly?",
        "options": [
            {"id": "a", "text": "FastAPI automatically spawns a separate OS process per call."},
            {"id": "b", "text": "It blocks the asyncio event loop, stalling concurrent requests on that worker."},
            {"id": "c", "text": "It only affects WebSocket connections, not HTTP routes."},
            {"id": "d", "text": "It triggers automatic SQLAlchemy rollback."},
        ],
        "correct_option": "b",
    },
    {
        "id": "q_sys_design",
        "topic": "System Design",
        "difficulty": "intermediate",
        "question": "Why is idempotency important when consuming background audio transcription jobs from a queue?",
        "options": [
            {"id": "a", "text": "Queues deliver at-least-once, so retries or worker crashes can deliver the same job more than once."},
            {"id": "b", "text": "Idempotency compresses WAV audio files by 50%."},
            {"id": "c", "text": "It eliminates the need for database transactions."},
            {"id": "d", "text": "It guarantees zero network latency between regions."},
        ],
        "correct_option": "a",
    },
    {
        "id": "q_asr_wer",
        "topic": "ASR",
        "difficulty": "intermediate",
        "question": "Why should WER/CER only be calculated against a human-verified reference transcript?",
        "options": [
            {"id": "a", "text": "Because JiWER throws a syntax error on short strings."},
            {"id": "b", "text": "Using another model or LLM output as ground truth creates circular bias and unreliable error rates."},
            {"id": "c", "text": "WER only measures audio sample rate."},
            {"id": "d", "text": "CER is always zero unless reference text is uppercase."},
        ],
        "correct_option": "b",
    },
    {
        "id": "q_dsa_complex",
        "topic": "DSA",
        "difficulty": "easy",
        "question": "What is the average-case time complexity of looking up a key in a hash map compared to binary search on a sorted array?",
        "options": [
            {"id": "a", "text": "O(n) for hash map vs O(1) for binary search"},
            {"id": "b", "text": "O(1) average for hash map vs O(log n) for binary search"},
            {"id": "c", "text": "O(log n) for both structures"},
            {"id": "d", "text": "O(n log n) for hash map vs O(n) for binary search"},
        ],
        "correct_option": "b",
    },
    {
        "id": "q_frontend_react",
        "topic": "React",
        "difficulty": "intermediate",
        "question": "In Next.js App Router, why should secret API keys like GROQ_API_KEY never use the NEXT_PUBLIC_ prefix?",
        "options": [
            {"id": "a", "text": "NEXT_PUBLIC_ variables are inlined into client JavaScript bundles and exposed to any browser user."},
            {"id": "b", "text": "NEXT_PUBLIC_ variables only work in CSS files."},
            {"id": "c", "text": "They cause TypeScript compilation to fail."},
            {"id": "d", "text": "They cannot contain alphanumeric characters."},
        ],
        "correct_option": "a",
    },
]

TARGET_ROLES = [
    "Backend Developer",
    "Frontend Developer",
    "Full Stack Developer",
    "AI/ML Engineer",
    "Speech & Audio Engineer",
    "Data Scientist",
]

INTERVIEW_MODES_INFO = [
    {"id": "technical", "label": "Technical Interview", "purpose": "Test core technical knowledge and architecture concepts"},
    {"id": "project_deep_dive", "label": "Project Deep Dive", "purpose": "Evaluate ownership, system decisions, and trade-offs"},
    {"id": "dsa", "label": "DSA Interview", "purpose": "Evaluate problem solving, edge cases, and complexity"},
    {"id": "hr", "label": "HR / Behavioral", "purpose": "STAR behavioral and situational communication"},
    {"id": "system_design", "label": "System Design", "purpose": "Scalability, reliability, storage, and trade-offs"},
    {"id": "resume_based", "label": "Resume-Based", "purpose": "Investigate specific claims and metrics from your resume"},
    {"id": "stress", "label": "Stress Interview", "purpose": "Handle challenging constraints and probing follow-ups"},
    {"id": "rapid_fire", "label": "Rapid Fire", "purpose": "Crisp, concise answers under tight time pressure"},
]


def evaluate_readiness(responses: dict) -> dict:
    """Compute objective readiness profile while distinguishing self-reported confidence from quiz results."""
    quiz_answers = responses.get("quiz_answers") or {}
    topic_correct: dict[str, int] = {}
    topic_total: dict[str, int] = {}
    correct_count = 0

    for q in ASSESSMENT_TECH_QUESTIONS:
        t = q["topic"]
        topic_total[t] = topic_total.get(t, 0) + 1
        if quiz_answers.get(q["id"]) == q["correct_option"]:
            correct_count += 1
            topic_correct[t] = topic_correct.get(t, 0) + 1
        else:
            topic_correct.setdefault(t, 0)

    total_q = len(ASSESSMENT_TECH_QUESTIONS)
    objective_score = round((correct_count / total_q) * 100.0, 1) if total_q else 0.0

    confidence_map: dict[str, int] = responses.get("confidence_ratings") or {}
    self_skills: list[str] = [str(s) for s in (responses.get("skills") or [])]
    struggles: list[str] = [str(s) for s in (responses.get("struggle_areas") or [])]

    strongest = [t for t, c in topic_correct.items() if c == topic_total[t]]
    gaps = [t for t, c in topic_correct.items() if c < topic_total[t]]
    for st in struggles:
        if st not in gaps:
            gaps.append(st)

    # Note any overconfidence gap explicitly (high self-rating vs missed quiz item)
    improvement_areas = [f"Reinforce {g} fundamentals (missed in objective diagnostic)" for g in gaps[:4]]
    for topic, conf in confidence_map.items():
        if conf >= 4 and topic in gaps:
            improvement_areas.insert(
                0,
                f"Calibration gap in {topic}: self-rated confidence {conf}/5, but objective diagnostic question was missed.",
            )

    exp = str(responses.get("experience_level") or "intermediate")
    if objective_score >= 80 and exp in ("senior", "staff"):
        rec_diff = "hard"
    elif objective_score >= 55:
        rec_diff = "intermediate"
    else:
        rec_diff = "easy"

    suggested_modes = ["technical", "resume_based"]
    if "System Design" in gaps or exp in ("senior", "staff"):
        suggested_modes.append("system_design")
    if "DSA" in gaps:
        suggested_modes.append("dsa")
    suggested_modes.append("hr")

    comm_strengths = []
    if responses.get("goals"):
        comm_strengths.append(f"Clear preparation objective: {str(responses['goals'])[:100]}")
    if responses.get("preferred_interview_language"):
        comm_strengths.append(f"Preferred language set to {responses['preferred_interview_language']}")

    return {
        "self_reported_skills": self_skills,
        "confidence_map": confidence_map,
        "objective_quiz_score": objective_score,
        "strongest_areas": strongest,
        "knowledge_gaps": gaps,
        "communication_strengths": comm_strengths or ["Completed baseline readiness diagnostic"],
        "improvement_areas": improvement_areas or ["Practice timed mock interviews across technical and behavioral modes"],
        "recommended_difficulty": rec_diff,
        "suggested_modes": suggested_modes[:4],
        "recommended_topics": (gaps + [s for s in self_skills if s not in gaps])[:6],
    }


def build_preparation_plan(db: Session, user: User, duration_days: int = 7) -> PreparationPlan:
    """Dynamically build a multi-day actionable preparation plan from real DB context."""
    readiness = db.scalar(select(ReadinessProfile).where(ReadinessProfile.user_id == user.id))
    latest_jd = db.scalar(
        select(JobDescription).where(JobDescription.user_id == user.id).order_by(JobDescription.created_at.desc())
    )
    latest_resume = db.scalar(
        select(ResumeDocument).where(ResumeDocument.user_id == user.id).order_by(ResumeDocument.is_active.desc(), ResumeDocument.created_at.desc())
    )
    turns = db.scalars(
        select(InterviewTurn)
        .join(InterviewSession, InterviewTurn.session_id == InterviewSession.id)
        .where(InterviewSession.user_id == user.id, InterviewTurn.answered_at.is_not(None))
    ).all()

    weak_topics: list[str] = []
    topic_scores: dict[str, list[float]] = {}
    fillers_total = 0
    for t in turns:
        if t.overall_score is not None:
            topic_scores.setdefault(t.topic, []).append(float(t.overall_score))
        fillers_total += int(t.filler_count or 0)
    for topic, scores in sorted(topic_scores.items(), key=lambda x: sum(x[1]) / len(x[1])):
        if sum(scores) / len(scores) < 78:
            weak_topics.append(topic)

    priority_topics: list[str] = []
    for src in (
        weak_topics,
        latest_jd.missing_skills if latest_jd else [],
        readiness.knowledge_gaps if readiness else [],
        readiness.recommended_topics if readiness else [],
        latest_resume.parsed_skills if latest_resume else [],
        ["System Design", "FastAPI", "PostgreSQL", "DSA", "Project Deep Dive", "Communication", "Full Mock"],
    ):
        for item in src or []:
            if item and item not in priority_topics:
                priority_topics.append(item)

    # Ensure last two days cover delivery/communication and full multi-mode simulation
    bank = db.scalars(select(QuestionBankItem)).all()

    # Deactivate older active plans
    for prev in db.scalars(select(PreparationPlan).where(PreparationPlan.user_id == user.id, PreparationPlan.is_active.is_(True))).all():
        prev.is_active = False

    target_role = (latest_jd.title if latest_jd else "") or "Target Software/ML Role"
    plan = PreparationPlan(
        user_id=user.id,
        title=f"{duration_days}-Day Prep Plan — {target_role}",
        goal_summary=(
            f"Targeted plan derived from "
            f"{'your readiness diagnostic, ' if readiness else ''}"
            f"{'JD skill gaps, ' if latest_jd else ''}"
            f"{f'{len(turns)} evaluated interview turns' if turns else 'your profile setup'}."
        ),
        duration_days=duration_days,
        generated_from={
            "has_readiness": bool(readiness),
            "jd_id": latest_jd.id if latest_jd else None,
            "resume_id": latest_resume.id if latest_resume else None,
            "evaluated_turns": len(turns),
        },
        is_active=True,
    )
    db.add(plan)
    db.flush()

    today = datetime.now(timezone.utc).date()
    for day in range(1, duration_days + 1):
        if day == duration_days:
            topic = "Full Multi-Mode Mock"
            objective = "Run a combined Technical + Project Deep Dive + HR interview under realistic timing and review your report."
        elif day == duration_days - 1 and duration_days >= 4:
            topic = "Communication & Delivery"
            objective = (
                f"Practice concise STAR framing and reduce filler words ({fillers_total} detected across past turns) using Replay Studio."
                if fillers_total > 0
                else "Record 3 spoken answers focusing on steady 120–155 WPM pacing and structured transitions."
            )
        else:
            topic = priority_topics[(day - 1) % len(priority_topics)]
            source_reason = (
                "weak interview score"
                if topic in weak_topics
                else ("JD skill gap" if latest_jd and topic in (latest_jd.missing_skills or []) else "readiness & core focus")
            )
            objective = f"Master core concepts, trade-offs, and failure modes in {topic} ({source_reason})."

        matching_qs = [
            q.question_text
            for q in bank
            if topic.lower() in q.topic.lower() or any(topic.lower() in str(tag).lower() for tag in (q.tags or []))
        ][:3]
        if not matching_qs:
            matching_qs = [q.question_text for q in bank[:2]]

        db.add(
            PreparationTask(
                plan_id=plan.id,
                day_number=day,
                topic=topic,
                objective=objective,
                recommended_questions=matching_qs,
                status="pending",
                due_date=(today + timedelta(days=day - 1)).isoformat(),
            )
        )

    db.commit()
    db.refresh(plan)
    return plan
