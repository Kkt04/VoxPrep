"""Multi-mode interview question generation, evidence-based evaluation, and report synthesis."""
import re
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.models.entities import PromptVersion, QuestionBankItem, ResumeClaim
from app.services.llm.groq_service import GroqService, LLMUnavailable
from app.services.workspace.parsing import extract_skills_from_text

STOP_WORDS = {
    "about", "above", "after", "again", "against", "between", "could", "describe",
    "explain", "first", "found", "having", "however", "important", "include", "other",
    "should", "since", "their", "there", "these", "thing", "think", "those", "through",
    "using", "where", "which", "while", "would", "your", "with", "that", "this", "from",
    "what", "when", "have", "will", "into", "more", "than", "then", "also", "been",
}

MODE_CATEGORY_MAP = {
    "technical": ("technical", "Technical Interview"),
    "project_deep_dive": ("project_deep_dive", "Project Deep Dive"),
    "dsa": ("dsa", "DSA Interview"),
    "hr": ("behavioral", "HR / Behavioral"),
    "system_design": ("system_design", "System Design"),
    "resume_based": ("resume_based", "Resume Claim Verification"),
    "stress": ("stress", "Stress Interview"),
    "rapid_fire": ("rapid_fire", "Rapid Fire"),
}


def _active_prompt(db: Session, name: str, override_id: int | None = None) -> tuple[str, str | None]:
    """Return (version, system_prompt). An explicit override (used by Interviewer QA to test a
    non-active prompt version) wins only when it belongs to the same prompt family."""
    if override_id is not None:
        ov = db.get(PromptVersion, override_id)
        if ov and ov.name == name:
            return ov.version, ov.system_prompt
    pv = db.scalar(
        select(PromptVersion).where(PromptVersion.name == name, PromptVersion.is_active.is_(True)).order_by(PromptVersion.id.desc())
    )
    if pv:
        return pv.version, pv.system_prompt
    return "v2.0", None


def _extract_key_terms(text: str) -> list[str]:
    tokens = re.findall(r"[A-Za-z][A-Za-z0-9_+#.-]{2,}", (text or "").lower())
    seen = []
    for tok in tokens:
        if tok not in STOP_WORDS and tok not in seen:
            seen.append(tok)
    return seen


def _concept_present_in_answer(concept: str, answer_lower: str) -> bool:
    terms = _extract_key_terms(concept)
    if not terms:
        return concept.lower() in answer_lower
    return any(t in answer_lower for t in terms)


def generate_session_questions(
    db: Session,
    target_role: str,
    difficulty: str,
    n: int,
    resume_text: str,
    jd_text: str,
    focus_topics: list[str] | None = None,
    modes: list[dict] | None = None,
    persona: str = "structured_panel",
    language: str = "English",
    claims: list[ResumeClaim] | None = None,
    prompt_version_id: int | None = None,
) -> tuple[list[dict], str, str]:
    """Generate questions across single or combined interview modes."""
    prompt_ver, sys_prompt = _active_prompt(db, "question_generation", prompt_version_id)

    normalized_modes = modes or [{"mode": "technical", "count": n, "duration_minutes": max(5, n * 4)}]
    claims_ctx = "\n".join(f"- [{c.claim_type}] {c.claim_text}" for c in (claims or [])[:8])
    r_ctx = (resume_text.strip() + ("\n\nEXTRACTED CLAIMS:\n" + claims_ctx if claims_ctx else "")).strip()
    if not r_ctx:
        r_ctx = f"Candidate targeting {target_role}."
    j_ctx = jd_text.strip() or f"Role: {target_role}. Focus topics: {', '.join(focus_topics or ['System Design', 'Backend', 'Communication'])}."

    if GroqService.is_configured() and len(r_ctx) >= 20 and len(j_ctx) >= 20:
        try:
            modes_spec = ", ".join(f"{m['count']}x {m['mode']}" for m in normalized_modes)
            res = GroqService().generate_questions_multi_mode(
                resume_summary=r_ctx[:4000],
                jd_summary=j_ctx[:4000],
                modes_spec=modes_spec,
                difficulty=difficulty,
                persona=persona,
                language=language,
                system_override=sys_prompt,
            )
            seen_q: set[str] = set()
            deduped = []
            for q in res.questions:
                norm_q = q.question.strip().lower()
                if norm_q not in seen_q:
                    seen_q.add(norm_q)
                    deduped.append(q.model_dump())
            if deduped:
                return deduped[: max(n, sum(int(m.get("count", 1)) for m in normalized_modes))], "groq", prompt_ver
        except LLMUnavailable:
            pass

    # Deterministic grounded selection across requested modes + resume claims
    bank = db.scalars(select(QuestionBankItem)).all()
    jd_skills = {s.lower() for s in extract_skills_from_text(jd_text)}
    resume_skills = {s.lower() for s in extract_skills_from_text(resume_text)}
    focus = {t.lower() for t in (focus_topics or [])}
    role_tokens = {w.lower() for w in re.findall(r"[A-Za-z0-9]+", target_role or "") if len(w) > 2}

    used_questions: set[str] = set()
    questions: list[dict] = []
    claim_idx = 0

    for mode_cfg in normalized_modes:
        mode = mode_cfg.get("mode", "technical")
        count = int(mode_cfg.get("count", 1))
        cat_match, _ = MODE_CATEGORY_MAP.get(mode, ("technical", "Technical"))

        # Resume-based / project deep dive mode prioritizes extracted resume claims when available
        if mode in ("resume_based", "project_deep_dive") and claims and claim_idx < len(claims):
            while count > 0 and claim_idx < len(claims):
                c = claims[claim_idx]
                claim_idx += 1
                q_text = (
                    f"In your resume you noted: \"{c.claim_text}\". "
                    f"What was the core technical bottleneck, which design alternatives did you evaluate, and how did you measure the outcome?"
                )
                if q_text.lower() not in used_questions:
                    used_questions.add(q_text.lower())
                    questions.append({
                        "question": q_text,
                        "topic": c.technologies[0] if c.technologies else "Project Architecture",
                        "difficulty": difficulty,
                        "grounded_in": f"Resume claim: {c.title}",
                        "interview_mode": mode,
                        "expected_concepts": list({*(c.technologies or []), "problem context", "trade-offs", "measurable impact"})[:6],
                    })
                    count -= 1

        if count <= 0:
            continue

        def rank(q: QuestionBankItem) -> tuple[int, int, int, int]:
            mode_hit = 1 if (q.category == cat_match or mode == q.category) else 0
            tags = {t.lower() for t in (q.tags or [])} | {q.topic.lower()}
            skill_overlap = len(tags & (jd_skills | resume_skills | focus))
            diff_match = 1 if q.difficulty == difficulty else 0
            role_match = len(tags & role_tokens)
            return (mode_hit * 5 + skill_overlap * 3 + role_match * 2 + diff_match, -q.id, 0, 0)

        ordered = sorted(bank, key=rank, reverse=True)
        for q in ordered:
            if count <= 0:
                break
            if q.question_text.strip().lower() in used_questions:
                continue
            used_questions.add(q.question_text.strip().lower())
            tags = {t.lower() for t in (q.tags or [])} | {q.topic.lower()}
            overlap = sorted(tags & (jd_skills | resume_skills | focus))
            grounded = (
                f"Matched profile/JD topic: {', '.join(overlap)}"
                if overlap
                else f"Question bank ({mode.replace('_', ' ')} · {q.topic})"
            )
            questions.append({
                "question": q.question_text,
                "topic": q.topic,
                "difficulty": q.difficulty,
                "grounded_in": grounded,
                "interview_mode": mode,
                "expected_concepts": list(q.expected_points or []),
            })
            count -= 1

    return questions, "question_bank_fallback", prompt_ver


def _extract_evidence_quotes(answer_text: str, max_quotes: int = 3) -> list[str]:
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", answer_text or "") if len(s.strip()) >= 12]
    if not sentences and answer_text.strip():
        return [answer_text.strip()[:160]]
    return [s[:180] for s in sentences[:max_quotes]]


def evaluate_turn_answer(
    db: Session,
    question: str,
    topic: str,
    answer_text: str,
    speech_metrics: dict,
    interview_mode: str = "technical",
    expected_concepts_seed: list[str] | None = None,
    resume_summary: str = "",
    jd_summary: str = "",
    allow_followup: bool = True,
    prompt_version_id: int | None = None,
) -> dict:
    """Evidence-based evaluation across 8 rubric dimensions + anti-hallucination concept check."""
    prompt_ver, sys_prompt = _active_prompt(db, "answer_evaluation", prompt_version_id)
    ans_lower = (answer_text or "").lower()

    expected_points = list(expected_concepts_seed or [])
    if not expected_points:
        bank_item = db.scalar(select(QuestionBankItem).where(QuestionBankItem.question_text == question))
        if bank_item and bank_item.expected_points:
            expected_points = [str(p) for p in bank_item.expected_points]
    if interview_mode == "hr" and not expected_points:
        expected_points = ["situation context", "task ownership", "concrete action", "measurable result"]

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
                interview_mode=interview_mode,
                expected_concepts=expected_points,
                answer_text=answer_text,
                resume_summary=resume_summary[:2000],
                jd_summary=jd_summary[:2000],
                speech_summary=speech_summary,
                system_override=sys_prompt,
            )
            data = res.model_dump()
            # Guard: never mark a concept missing if its terms explicitly appear in candidate answer
            data["missing_concepts"] = [
                mc for mc in (data.get("missing_concepts") or []) if not _concept_present_in_answer(str(mc), ans_lower)
            ]
            # Guard: evidence must be verbatim from the transcript; drop quotes the model invented
            ans_norm = " ".join(ans_lower.split())
            data["transcript_evidence"] = [
                q for q in (data.get("transcript_evidence") or []) if " ".join(str(q).lower().split()) in ans_norm
            ]
            if not allow_followup:
                data["followup_question"] = None
            data["evaluation_mode"] = "groq"
            data["prompt_version"] = prompt_ver
            data["model_identifier"] = GroqService.active_model_id()
            return data
        except LLMUnavailable:
            pass

    # Deterministic evidence-based fallback scoring across all 8 rubric dimensions
    words = re.findall(r"[A-Za-z0-9']+", answer_text or "")
    word_count = len(words)
    evidence_quotes = _extract_evidence_quotes(answer_text)

    correct_concepts: list[str] = []
    missing_concepts: list[str] = []
    if expected_points:
        for pt in expected_points:
            if _concept_present_in_answer(pt, ans_lower):
                correct_concepts.append(pt)
            else:
                missing_concepts.append(pt)
        concept_ratio = len(correct_concepts) / len(expected_points)
    else:
        q_terms = _extract_key_terms(f"{topic} {question}")[:8]
        correct_concepts = [t for t in q_terms if t in ans_lower]
        missing_concepts = [t for t in q_terms if t not in ans_lower][:4]
        concept_ratio = len(correct_concepts) / max(len(q_terms), 1)

    depth_ratio = min(word_count / 75.0, 1.0)
    reasoning_markers = sum(1 for w in ("because", "therefore", "trade-off", "tradeoff", "cost", "latency", "however", "whereas", "measure") if w in ans_lower)
    reasoning_ratio = min(reasoning_markers / 3.0, 1.0)

    # 8 rubric dimensions (0-10 scale)
    tech_correctness = round(min(10.0, max(1.0 if word_count else 0.0, 2.0 + concept_ratio * 6.5 + depth_ratio * 1.5)), 1)
    relevance = round(min(10.0, max(1.0 if word_count else 0.0, 3.0 + concept_ratio * 5.0 + depth_ratio * 2.0)), 1)
    completeness = round(min(10.0, max(1.0 if word_count else 0.0, 1.5 + concept_ratio * 6.5 + depth_ratio * 2.0)), 1)
    conceptual = round(min(10.0, max(1.0 if word_count else 0.0, 2.0 + concept_ratio * 6.0 + reasoning_ratio * 2.0)), 1)
    logical_reasoning = round(min(10.0, max(1.0 if word_count else 0.0, 2.5 + depth_ratio * 3.5 + reasoning_ratio * 4.0)), 1)
    problem_solving = round(min(10.0, max(1.0 if word_count else 0.0, 2.0 + concept_ratio * 4.5 + reasoning_ratio * 3.5)), 1)

    # Delivery & explanation quality
    wpm = speech_metrics.get("speaking_rate_wpm")
    fillers = int(speech_metrics.get("filler_count") or 0)
    pace_pts = 2.5 if (wpm is not None and 110 <= wpm <= 165) else (1.7 if wpm is not None else 1.8)
    filler_penalty = min(2.0, fillers * 0.4)
    explanation_quality = round(min(10.0, max(1.0 if word_count else 0.0, 2.5 + depth_ratio * 4.5 + reasoning_ratio * 3.0)), 1)
    communication_clarity = round(min(10.0, max(1.0 if word_count else 0.0, 3.0 + depth_ratio * 3.5 + pace_pts - filler_penalty)), 1)

    rubric_scores = {
        "technical_correctness": tech_correctness,
        "relevance": relevance,
        "completeness": completeness,
        "conceptual_understanding": conceptual,
        "logical_reasoning": logical_reasoning,
        "problem_solving": problem_solving,
        "explanation_quality": explanation_quality,
        "communication_clarity": communication_clarity,
    }

    content_avg_10 = (
        tech_correctness + relevance + completeness + conceptual + logical_reasoning + problem_solving
    ) / 6.0
    delivery_avg_10 = (explanation_quality + communication_clarity) / 2.0

    technical_score = round(content_avg_10 * 10.0, 1)
    communication_score = round(delivery_avg_10 * 10.0, 1)
    if speech_metrics.get("audio_quality_status") == "poor":
        communication_score = round(max(10.0, communication_score - 6.0), 1)
    overall_score = round(0.6 * technical_score + 0.4 * communication_score, 1)

    gap_parts = []
    if word_count < 25:
        gap_parts.append("Answer is too brief to demonstrate architectural depth or concrete edge-case reasoning.")
    if missing_concepts:
        gap_parts.append(f"Did not address expected concept(s): {', '.join(missing_concepts[:4])}.")
    if interview_mode == "hr":
        star_missing = [k for k in ("situation", "task", "action", "result") if k in [m.lower() for m in missing_concepts]]
        if star_missing:
            gap_parts.append(f"STAR framing can be strengthened around: {', '.join(star_missing)}.")

    suggested_answer = (
        f"A strong {interview_mode.replace('_', ' ')} response on {topic} should clearly cover "
        + (", ".join(expected_points[:5]) if expected_points else f"core {topic} principles and trade-offs")
        + ", supported by a concrete production example and measurable impact."
    )

    feedback_parts = []
    if correct_concepts:
        feedback_parts.append(f"Covered: {', '.join(correct_concepts[:4])}.")
    if gap_parts:
        feedback_parts.extend(gap_parts)
    if fillers >= 3:
        feedback_parts.append(f"Detected {fillers} filler word(s) in delivery.")
    if wpm is not None and (wpm < 95 or wpm > 180):
        feedback_parts.append(f"Speaking pace measured at {wpm} WPM (target 115–160 WPM).")

    followup = None
    if allow_followup and missing_concepts and word_count > 0:
        if interview_mode == "stress":
            followup = f"Under strict latency and failure constraints, how would your design handle {missing_concepts[0]}?"
        else:
            followup = f"Can you elaborate specifically on {missing_concepts[0]} in the context of {topic}?"

    return {
        "technical_score": technical_score,
        "communication_score": communication_score,
        "overall_score": overall_score,
        "rubric_scores": rubric_scores,
        "correct_concepts": correct_concepts[:6],
        "missing_concepts": missing_concepts[:5],
        "incorrect_statements": [],
        "explanation_gap": " ".join(gap_parts),
        "transcript_evidence": evidence_quotes,
        "suggested_answer": suggested_answer,
        "feedback": " ".join(feedback_parts) if feedback_parts else "Clear response grounded in the question requirements.",
        "followup_question": followup,
        "evaluation_mode": "heuristic_fallback",
        "prompt_version": prompt_ver,
        "model_identifier": "deterministic_rubric_v2",
    }


def synthesize_report(db: Session, title: str, target_role: str, turns: list[dict]) -> dict:
    """Synthesize final interview report from evaluated turns."""
    prompt_ver, sys_prompt = _active_prompt(db, "report_synthesis")

    if GroqService.is_configured() and turns:
        try:
            summary_lines = [
                f"Turn {t['turn_index']} ({t['topic']}): tech={t['technical_score']}, "
                f"comm={t['communication_score']}, missing={t['missing_concepts']}, feedback={t['feedback']}"
                for t in turns
            ]
            res = GroqService().synthesize_interview_report(
                title, target_role, "\n".join(summary_lines)[:5000], system_override=sys_prompt
            )
            return res.model_dump() | {"evaluation_mode": "groq", "prompt_version": prompt_ver}
        except LLMUnavailable:
            pass

    scored = [t for t in turns if t.get("technical_score") is not None]
    if not scored:
        return {
            "report_summary": "Interview completed with no answered turns scored.",
            "strengths": [],
            "improvements": ["Submit answers to at least one question to receive topic-level scoring."],
            "recommended_topics": [],
            "evaluation_mode": "heuristic_fallback",
            "prompt_version": prompt_ver,
        }

    avg_tech = sum(t["technical_score"] for t in scored) / len(scored)
    avg_comm = sum(t["communication_score"] for t in scored) / len(scored)
    by_topic: dict[str, list[float]] = {}
    missing_all: list[str] = []
    for t in scored:
        by_topic.setdefault(t["topic"], []).append(t["technical_score"])
        for m in t.get("missing_concepts") or []:
            if m not in missing_all:
                missing_all.append(m)

    topic_avgs = sorted(((k, sum(v) / len(v)) for k, v in by_topic.items()), key=lambda x: x[1], reverse=True)
    strengths = [f"Strong technical coverage on {topic} ({score:.0f}/100)" for topic, score in topic_avgs if score >= 75][:4]
    if avg_comm >= 75:
        strengths.append(f"Clear delivery & structure (communication average {avg_comm:.1f}/100)")
    improvements = [f"Reinforce {topic} fundamentals ({score:.0f}/100)" for topic, score in reversed(topic_avgs) if score < 75][:4]
    if missing_all:
        improvements.append(f"Address recurring concept gaps: {', '.join(missing_all[:4])}")
    recommended_topics = [topic for topic, score in reversed(topic_avgs) if score < 80][:4]
    if not recommended_topics and topic_avgs:
        recommended_topics = [topic_avgs[-1][0]]

    return {
        "report_summary": (
            f"Completed {len(scored)} evaluated turn(s) for {target_role}. "
            f"Answer technical average: {avg_tech:.1f}/100; Speech & communication average: {avg_comm:.1f}/100."
        ),
        "strengths": strengths or ["Completed structured multi-turn interview practice."],
        "improvements": improvements or ["Continue practicing harder architecture and trade-off follow-ups."],
        "recommended_topics": recommended_topics,
        "evaluation_mode": "heuristic_fallback",
        "prompt_version": prompt_ver,
    }
