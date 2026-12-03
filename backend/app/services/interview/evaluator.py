"""Interview question generation, answer evaluation, and report synthesis.

Uses GroqService when GROQ_API_KEY + GROQ_MODEL are configured; otherwise uses
transparent deterministic heuristic evaluation grounded in question topics,
expected concepts, and real speech analytics (never random numbers).
"""
import re
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.models.entities import QuestionBankItem
from app.services.llm.groq_service import GroqService, LLMUnavailable
from app.services.workspace.parsing import extract_skills_from_text

STOP_WORDS = {
    "about", "above", "after", "again", "against", "between", "could", "describe",
    "explain", "first", "found", "having", "however", "important", "include", "other",
    "should", "since", "their", "there", "these", "thing", "think", "those", "through",
    "using", "where", "which", "while", "would", "your", "with", "that", "this", "from",
    "what", "when", "have", "will", "into", "more", "than", "then", "also", "been",
}


def generate_session_questions(
    db: Session,
    target_role: str,
    difficulty: str,
    n: int,
    resume_text: str,
    jd_text: str,
    focus_topics: list[str] | None = None,
) -> tuple[list[dict], str]:
    """Generate questions via Groq if configured, else select grounded questions from QuestionBankItem."""
    if GroqService.is_configured():
        try:
            r_ctx = resume_text.strip() or f"Candidate targeting {target_role}."
            j_ctx = jd_text.strip() or f"Role: {target_role}. Focus topics: {', '.join(focus_topics or ['System Design', 'Backend', 'Communication'])}."
            if len(r_ctx) >= 20 and len(j_ctx) >= 20:
                res = GroqService().generate_questions(r_ctx[:4000], j_ctx[:4000], n, difficulty)
                return [q.model_dump() for q in res.questions], "groq"
        except LLMUnavailable:
            pass

    # Deterministic fallback: rank question bank items by matching JD/resume/focus topics and difficulty
    bank = db.scalars(select(QuestionBankItem)).all()
    jd_skills = {s.lower() for s in extract_skills_from_text(jd_text)}
    resume_skills = {s.lower() for s in extract_skills_from_text(resume_text)}
    focus = {t.lower() for t in (focus_topics or [])}
    role_tokens = {w.lower() for w in re.findall(r"[A-Za-z0-9]+", target_role or "") if len(w) > 2}

    def rank(q: QuestionBankItem) -> tuple[int, int, int]:
        tags = {t.lower() for t in (q.tags or [])} | {q.topic.lower()}
        skill_overlap = len(tags & (jd_skills | resume_skills | focus))
        diff_match = 1 if q.difficulty == difficulty else 0
        role_match = len(tags & role_tokens)
        return (skill_overlap * 3 + role_match * 2 + diff_match, -q.id)

    ordered = sorted(bank, key=rank, reverse=True)[:n]
    questions = []
    for q in ordered:
        tags = {t.lower() for t in (q.tags or [])} | {q.topic.lower()}
        overlap = sorted(tags & (jd_skills | resume_skills | focus))
        if overlap:
            grounded = f"Matched profile/JD topic: {', '.join(overlap)}"
        else:
            grounded = f"Question bank core competency ({q.topic})"
        questions.append({
            "question": q.question_text,
            "topic": q.topic,
            "difficulty": q.difficulty,
            "grounded_in": grounded,
        })
    return questions, "question_bank_fallback"


def _extract_key_terms(text: str) -> list[str]:
    tokens = re.findall(r"[A-Za-z][A-Za-z0-9_+#.-]{2,}", (text or "").lower())
    seen = []
    for tok in tokens:
        if tok not in STOP_WORDS and tok not in seen:
            seen.append(tok)
    return seen


def evaluate_turn_answer(
    db: Session,
    question: str,
    topic: str,
    answer_text: str,
    speech_metrics: dict,
    resume_summary: str = "",
    jd_summary: str = "",
    allow_followup: bool = True,
) -> dict:
    """Evaluate a candidate's answer using Groq when configured, or deterministic rubric scoring."""
    speech_summary = (
        f"WPM={speech_metrics.get('speaking_rate_wpm')}, "
        f"fillers={speech_metrics.get('filler_count')}, "
        f"avg_pause_s={speech_metrics.get('avg_pause_s')}, "
        f"audio_quality={speech_metrics.get('audio_quality_status')}"
    )

    if GroqService.is_configured():
        try:
            res = GroqService().evaluate_answer(
                question=question,
                topic=topic,
                answer_text=answer_text,
                resume_summary=resume_summary[:2000],
                jd_summary=jd_summary[:2000],
                speech_summary=speech_summary,
            )
            data = res.model_dump()
            if not allow_followup:
                data["followup_question"] = None
            data["evaluation_mode"] = "groq"
            return data
        except LLMUnavailable:
            pass

    # Deterministic rubric scoring grounded in word count, expected points, topic keywords & speech analytics
    words = re.findall(r"[A-Za-z0-9']+", answer_text or "")
    word_count = len(words)
    ans_lower = (answer_text or "").lower()

    # Check matching QuestionBankItem expected points if available
    expected_points: list[str] = []
    bank_item = db.scalar(select(QuestionBankItem).where(QuestionBankItem.question_text == question))
    if bank_item and bank_item.expected_points:
        expected_points = [str(p) for p in bank_item.expected_points]

    missing_concepts: list[str] = []
    if expected_points:
        matched_pts = 0
        for pt in expected_points:
            terms = _extract_key_terms(pt)
            if any(t in ans_lower for t in terms):
                matched_pts += 1
            else:
                missing_concepts.append(pt)
        concept_ratio = matched_pts / len(expected_points)
    else:
        q_terms = _extract_key_terms(f"{topic} {question}")[:8]
        matched_terms = [t for t in q_terms if t in ans_lower]
        missing_concepts = [t for t in q_terms if t not in ans_lower][:4]
        concept_ratio = len(matched_terms) / max(len(q_terms), 1)

    # Length & substance component (0..45) + concept coverage component (0..55)
    substance = min(word_count / 75.0, 1.0) * 45.0
    technical_score = round(min(100.0, max(10.0 if word_count > 0 else 0.0, substance + concept_ratio * 55.0)), 1)

    # Communication score: clarity/structure length + WPM + filler rate + pauses + audio quality
    comm = min(word_count / 60.0, 1.0) * 60.0
    wpm = speech_metrics.get("speaking_rate_wpm")
    if wpm is not None:
        if 110 <= wpm <= 165:
            comm += 25.0
        elif 85 <= wpm <= 190:
            comm += 17.0
        else:
            comm += 9.0
    else:
        comm += 18.0  # text-only answer baseline structure credit

    fillers = int(speech_metrics.get("filler_count") or 0)
    comm += max(0.0, 15.0 - fillers * 2.5)
    if speech_metrics.get("audio_quality_status") == "poor":
        comm = max(0.0, comm - 8.0)
    communication_score = round(min(100.0, max(10.0 if word_count > 0 else 0.0, comm)), 1)
    overall_score = round(0.6 * technical_score + 0.4 * communication_score, 1)

    notes = []
    if word_count < 25:
        notes.append("Response was brief; expand with concrete architectural trade-offs and examples.")
    elif word_count >= 60:
        notes.append("Solid response depth and explanation length.")
    if missing_concepts:
        notes.append(f"Consider covering: {', '.join(missing_concepts[:3])}.")
    if fillers >= 3:
        notes.append(f"Detected {fillers} filler words; slowing transitions can improve clarity.")
    if wpm is not None and (wpm < 95 or wpm > 180):
        notes.append(f"Speaking pace measured at {wpm} WPM (ideal technical explanation pace is ~115-160 WPM).")

    followup = None
    if allow_followup and missing_concepts and word_count > 0:
        followup = f"Can you elaborate specifically on {missing_concepts[0]} in the context of {topic}?"

    return {
        "technical_score": technical_score,
        "communication_score": communication_score,
        "overall_score": overall_score,
        "feedback": " ".join(notes) if notes else "Clear response covering the core prompt requirements.",
        "missing_concepts": missing_concepts[:4],
        "followup_question": followup,
        "evaluation_mode": "heuristic_fallback",
    }


def synthesize_report(
    title: str,
    target_role: str,
    turns: list[dict],
) -> dict:
    """Synthesize final interview report from evaluated turns."""
    if GroqService.is_configured() and turns:
        try:
            summary_lines = [
                f"Turn {t['turn_index']} ({t['topic']}): overall={t['overall_score']}, tech={t['technical_score']}, "
                f"comm={t['communication_score']}, missing={t['missing_concepts']}, feedback={t['feedback']}"
                for t in turns
            ]
            res = GroqService().synthesize_interview_report(title, target_role, "\n".join(summary_lines)[:5000])
            return res.model_dump() | {"evaluation_mode": "groq"}
        except LLMUnavailable:
            pass

    scored = [t for t in turns if t.get("overall_score") is not None]
    if not scored:
        return {
            "report_summary": "Interview completed with no answered turns scored.",
            "strengths": [],
            "improvements": ["Submit answers to at least one question to receive topic-level scoring."],
            "recommended_topics": [],
            "evaluation_mode": "heuristic_fallback",
        }

    avg_tech = sum(t["technical_score"] for t in scored) / len(scored)
    avg_comm = sum(t["communication_score"] for t in scored) / len(scored)
    by_topic: dict[str, list[float]] = {}
    missing_all: list[str] = []
    for t in scored:
        by_topic.setdefault(t["topic"], []).append(t["overall_score"])
        for m in t.get("missing_concepts") or []:
            if m not in missing_all:
                missing_all.append(m)

    topic_avgs = sorted(((k, sum(v) / len(v)) for k, v in by_topic.items()), key=lambda x: x[1], reverse=True)
    strengths = [f"Strong performance on {topic} ({score:.0f}/100)" for topic, score in topic_avgs if score >= 75][:4]
    if avg_comm >= 75:
        strengths.append(f"Clear verbal delivery (communication average {avg_comm:.1f}/100)")
    improvements = [f"Reinforce {topic} fundamentals ({score:.0f}/100)" for topic, score in reversed(topic_avgs) if score < 75][:4]
    if missing_all:
        improvements.append(f"Address recurring concept gaps: {', '.join(missing_all[:4])}")
    recommended_topics = [topic for topic, score in reversed(topic_avgs) if score < 80][:4]
    if not recommended_topics and topic_avgs:
        recommended_topics = [topic_avgs[-1][0]]

    return {
        "report_summary": (
            f"Completed {len(scored)} evaluated turn(s) for {target_role}. "
            f"Technical average: {avg_tech:.1f}/100; Communication average: {avg_comm:.1f}/100."
        ),
        "strengths": strengths or ["Completed structured interview response practice."],
        "improvements": improvements or ["Continue practicing harder system design trade-offs."],
        "recommended_topics": recommended_topics,
        "evaluation_mode": "heuristic_fallback",
    }
