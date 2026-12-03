"""Database-backed candidate dashboard & progress aggregation."""
from collections import Counter, defaultdict
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.models.entities import (
    Annotation,
    AuditLog,
    CandidateProfile,
    Dataset,
    DatasetSample,
    ExperimentResult,
    InterviewSession,
    InterviewTurn,
    JobDescription,
    PreparationPlan,
    QuestionBankItem,
    ReadinessProfile,
    ResumeClaim,
    ResumeDocument,
    User,
)

ACTION_LABELS = {
    "interview_completed": "Interview completed",
    "interview_started": "Mock interview started",
    "resume_uploaded": "Resume uploaded",
    "jd_analyzed": "Job description analyzed",
    "report_generated": "Evaluation report generated",
    "annotation_review": "Reviewer feedback received",
    "profile_updated": "Candidate profile updated",
    "dataset_create": "Audio dataset created",
    "sample_upload": "Audio sample uploaded",
}


def build_candidate_dashboard(db: Session, user: User) -> dict:
    profile = db.scalar(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    resumes = db.scalars(
        select(ResumeDocument).where(ResumeDocument.user_id == user.id).order_by(ResumeDocument.created_at.desc())
    ).all()
    jds = db.scalars(
        select(JobDescription).where(JobDescription.user_id == user.id).order_by(JobDescription.created_at.desc())
    ).all()
    sessions = db.scalars(
        select(InterviewSession).where(InterviewSession.user_id == user.id).order_by(InterviewSession.started_at.asc())
    ).all()
    session_ids = [s.id for s in sessions]
    turns = (
        db.scalars(select(InterviewTurn).where(InterviewTurn.session_id.in_(session_ids)).order_by(InterviewTurn.id.asc())).all()
        if session_ids
        else []
    )

    completed = [s for s in sessions if s.status == "completed"]
    answered_turns = [t for t in turns if t.answered_at is not None]

    total_practice_s = sum(float(s.duration_s or 0.0) for s in sessions)
    scored_overall = [float(s.overall_score) for s in completed if s.overall_score is not None]
    scored_tech = [float(s.technical_score) for s in completed if s.technical_score is not None]
    scored_comm = [float(s.communication_score) for s in completed if s.communication_score is not None]

    avg_overall = round(sum(scored_overall) / len(scored_overall), 1) if scored_overall else None
    avg_tech = round(sum(scored_tech) / len(scored_tech), 1) if scored_tech else None
    avg_comm = round(sum(scored_comm) / len(scored_comm), 1) if scored_comm else None

    improvement_delta = None
    if len(scored_overall) >= 2:
        improvement_delta = round(scored_overall[-1] - scored_overall[-2], 1)

    # Trends
    turns_by_session: dict[int, list[InterviewTurn]] = defaultdict(list)
    for t in turns:
        turns_by_session[t.session_id].append(t)

    score_trend = []
    speech_trends = []
    activity_counts: dict[str, dict] = defaultdict(lambda: {"interviews": 0, "questions": 0})
    for s in sessions:
        day_key = (s.completed_at or s.started_at).strftime("%Y-%m-%d")
        activity_counts[day_key]["interviews"] += 1
        s_turns = [t for t in turns_by_session.get(s.id, []) if t.answered_at is not None]
        activity_counts[day_key]["questions"] += len(s_turns)

        if s.status == "completed" and s.overall_score is not None:
            score_trend.append({
                "session_id": s.id,
                "date": day_key,
                "label": s.title[:24],
                "overall_score": round(float(s.overall_score), 1),
                "technical_score": round(float(s.technical_score or 0.0), 1),
                "communication_score": round(float(s.communication_score or 0.0), 1),
            })

        wpms = [float(t.speaking_rate_wpm) for t in s_turns if t.speaking_rate_wpm is not None]
        fillers = sum(int(t.filler_count or 0) for t in s_turns)
        pauses = [float(t.avg_pause_s) for t in s_turns if t.avg_pause_s is not None]
        if wpms or s_turns:
            speech_trends.append({
                "session_id": s.id,
                "date": day_key,
                "label": s.title[:24],
                "avg_wpm": round(sum(wpms) / len(wpms), 1) if wpms else None,
                "filler_count": fillers,
                "avg_pause_s": round(sum(pauses) / len(pauses), 2) if pauses else None,
            })

    topic_scores: dict[str, list[float]] = defaultdict(list)
    missing_counter: Counter = Counter()
    for t in answered_turns:
        if t.overall_score is not None:
            topic_scores[t.topic or "General"].append(float(t.overall_score))
        for mc in t.missing_concepts or []:
            missing_counter[str(mc)] += 1

    topic_performance = [
        {
            "topic": topic,
            "avg_score": round(sum(vals) / len(vals), 1),
            "attempts": len(vals),
        }
        for topic, vals in sorted(topic_scores.items(), key=lambda x: sum(x[1]) / len(x[1]), reverse=True)
    ]

    activity_over_time = [
        {"date": d, "interviews": vals["interviews"], "questions": vals["questions"]}
        for d, vals in sorted(activity_counts.items())
    ]

    # Recent sessions (newest first)
    recent_sessions = []
    for s in reversed(sessions[-10:]):
        s_turns = turns_by_session.get(s.id, [])
        has_recording = any(bool(t.audio_path) for t in s_turns)
        recent_sessions.append({
            "id": s.id,
            "title": s.title,
            "target_role": s.target_role,
            "difficulty": s.difficulty,
            "started_at": s.started_at.isoformat(),
            "completed_at": s.completed_at.isoformat() if s.completed_at else None,
            "duration_s": round(float(s.duration_s or 0.0), 1),
            "overall_score": s.overall_score,
            "technical_score": s.technical_score,
            "communication_score": s.communication_score,
            "status": s.status,
            "has_recording": has_recording,
            "question_count": len(s_turns),
        })

    # Skill gap analysis derived strictly from real evaluations + latest JD gaps
    strongest_skills = [t for t in topic_performance if t["avg_score"] >= 75][:5]
    weakest_skills = [t for t in reversed(topic_performance) if t["avg_score"] < 75][:5]
    if not weakest_skills and len(topic_performance) > 1:
        weakest_skills = [topic_performance[-1]]

    latest_jd = jds[0] if jds else None
    jd_missing = (latest_jd.missing_skills or []) if latest_jd else []

    candidate_gap_topics = [w["topic"] for w in weakest_skills] + [s for s in jd_missing if s not in [w["topic"] for w in weakest_skills]]
    bank_items = db.scalars(select(QuestionBankItem)).all()
    recommended_questions = []
    for q in bank_items:
        q_tags = {t.lower() for t in (q.tags or [])} | {q.topic.lower()}
        if any(g.lower() in q_tags for g in candidate_gap_topics):
            recommended_questions.append({"id": q.id, "topic": q.topic, "difficulty": q.difficulty, "question": q.question_text})
        if len(recommended_questions) >= 5:
            break

    suggested_next = None
    if weakest_skills:
        w = weakest_skills[0]
        suggested_next = {
            "target_role": (profile.target_role if profile and profile.target_role else (latest_jd.title if latest_jd else "Software Engineer")),
            "focus_topic": w["topic"],
            "difficulty": "intermediate",
            "reason": f"Lowest average evaluation score on {w['topic']} ({w['avg_score']}/100 across {w['attempts']} turn(s)).",
        }
    elif jd_missing:
        suggested_next = {
            "target_role": latest_jd.title if latest_jd else "Software Engineer",
            "focus_topic": jd_missing[0],
            "difficulty": "intermediate",
            "reason": f"Skill gap identified in your analyzed job description '{latest_jd.title}'.",
        }

    # Speech Intelligence Snapshot
    wpms_all = [float(t.speaking_rate_wpm) for t in answered_turns if t.speaking_rate_wpm is not None]
    pauses_all = [float(t.avg_pause_s) for t in answered_turns if t.avg_pause_s is not None]
    fillers_all = sum(int(t.filler_count or 0) for t in answered_turns)
    quality_turns = [t.audio_quality_status for t in answered_turns if t.audio_quality_status and t.audio_quality_status != "unknown"]
    latest_quality = quality_turns[-1] if quality_turns else "no_audio"

    # Verified transcription accuracy (WER) ONLY when a verified reference exists (turns OR user's dataset experiments)
    wer_values = [float(t.wer) for t in answered_turns if t.reference_transcript and t.wer is not None]
    if not wer_values:
        user_ds_ids = db.scalars(select(Dataset.id).where(Dataset.owner_id == user.id, Dataset.deleted_at.is_(None))).all()
        if user_ds_ids:
            sample_ids = db.scalars(
                select(DatasetSample.id).where(DatasetSample.dataset_id.in_(user_ds_ids), DatasetSample.reference_text.is_not(None))
            ).all()
            if sample_ids:
                wer_values = [
                    float(r.wer)
                    for r in db.scalars(
                        select(ExperimentResult).where(ExperimentResult.sample_id.in_(sample_ids), ExperimentResult.wer.is_not(None), ExperimentResult.failed.is_(False))
                    ).all()
                ]
    avg_wer = round(sum(wer_values) / len(wer_values), 4) if wer_values else None

    # Recent activity from AuditLog + Annotation reviews on user's samples
    logs = db.scalars(
        select(AuditLog).where(AuditLog.user_id == user.id).order_by(AuditLog.created_at.desc()).limit(15)
    ).all()
    recent_activity = []
    for lg in logs:
        if lg.action in ("login", "register") and len(logs) > 5:
            continue
        recent_activity.append({
            "id": lg.id,
            "action": lg.action,
            "label": ACTION_LABELS.get(lg.action, lg.action.replace("_", " ").capitalize()),
            "resource": lg.resource,
            "detail": lg.detail,
            "at": lg.created_at.isoformat(),
        })

    # Include reviewer feedback events targeting samples owned by this user
    user_datasets = db.scalars(select(Dataset.id).where(Dataset.owner_id == user.id)).all()
    if user_datasets:
        user_sample_ids = db.scalars(select(DatasetSample.id).where(DatasetSample.dataset_id.in_(user_datasets))).all()
        if user_sample_ids:
            reviewed_anns = db.scalars(
                select(Annotation)
                .where(Annotation.sample_id.in_(user_sample_ids), Annotation.status.in_(["approved", "rejected"]))
                .order_by(Annotation.created_at.desc())
                .limit(5)
            ).all()
            for ann in reviewed_anns:
                recent_activity.append({
                    "id": 100000 + ann.id,
                    "action": "reviewer_feedback",
                    "label": "Reviewer feedback received",
                    "resource": f"annotation:{ann.id}",
                    "detail": f"{ann.label} ({ann.status})",
                    "at": ann.created_at.isoformat(),
                })
    recent_activity.sort(key=lambda x: x["at"], reverse=True)

    readiness = db.scalar(select(ReadinessProfile).where(ReadinessProfile.user_id == user.id))
    active_plan = db.scalar(
        select(PreparationPlan).where(PreparationPlan.user_id == user.id, PreparationPlan.is_active.is_(True)).order_by(PreparationPlan.id.desc())
    )
    plan_summary = None
    if active_plan:
        tasks = active_plan.tasks or []
        completed_tasks = sum(1 for t in tasks if t.status == "completed")
        next_task = next((t for t in tasks if t.status in ("pending", "needs_practice")), None)
        plan_summary = {
            "id": active_plan.id,
            "title": active_plan.title,
            "total_tasks": len(tasks),
            "completed_tasks": completed_tasks,
            "progress_pct": round((completed_tasks / len(tasks)) * 100.0, 1) if tasks else 0.0,
            "next_task": {
                "id": next_task.id,
                "day_number": next_task.day_number,
                "topic": next_task.topic,
                "objective": next_task.objective,
                "due_date": next_task.due_date,
                "status": next_task.status,
            }
            if next_task
            else None,
        }

    claims_total = len(db.scalars(select(ResumeClaim.id).where(ResumeClaim.user_id == user.id)).all())

    return {
        "candidate": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "role": user.role,
            "target_role": profile.target_role if profile else "",
            "headline": profile.headline if profile else "",
            "profile_completed": bool(profile and (profile.target_role or profile.skills)),
            "readiness_completed": bool(readiness),
            "has_resume": len(resumes) > 0,
            "has_jd": len(jds) > 0,
            "active_resume_name": resumes[0].filename if resumes else None,
            "latest_jd_title": latest_jd.title if latest_jd else None,
            "claims_count": claims_total,
        },
        "readiness": {
            "completed": bool(readiness),
            "objective_quiz_score": readiness.objective_quiz_score if readiness else None,
            "recommended_difficulty": readiness.recommended_difficulty if readiness else None,
            "knowledge_gaps": readiness.knowledge_gaps if readiness else [],
            "suggested_modes": readiness.suggested_modes if readiness else [],
        },
        "preparation_plan": plan_summary,
        "overview": {
            "total_interviews": len(sessions),
            "completed_interviews": len(completed),
            "total_practice_hours": round(total_practice_s / 3600.0, 2),
            "avg_overall_score": avg_overall,
            "avg_technical_score": avg_tech,
            "avg_communication_score": avg_comm,
            "questions_answered": len(answered_turns),
            "improvement_vs_previous": improvement_delta,
        },
        "trends": {
            "score_trend": score_trend,
            "topic_performance": topic_performance,
            "activity_over_time": activity_over_time,
            "speech_trends": speech_trends,
        },
        "recent_sessions": recent_sessions,
        "skill_gaps": {
            "strongest_skills": strongest_skills,
            "weakest_skills": weakest_skills,
            "frequent_missing_concepts": [
                {"concept": k, "count": v} for k, v in missing_counter.most_common(6)
            ],
            "jd_missing_skills": jd_missing,
            "recommended_topics": candidate_gap_topics[:6],
            "recommended_questions": recommended_questions,
            "suggested_next_session": suggested_next,
        },
        "speech_snapshot": {
            "avg_speaking_rate_wpm": round(sum(wpms_all) / len(wpms_all), 1) if wpms_all else None,
            "total_filler_words": fillers_all,
            "avg_pause_s": round(sum(pauses_all) / len(pauses_all), 2) if pauses_all else None,
            "audio_quality_status": latest_quality,
            "transcription_accuracy_pct": round(max(0.0, (1.0 - avg_wer) * 100.0), 1) if avg_wer is not None else None,
            "avg_wer": avg_wer,
            "has_verified_reference": avg_wer is not None,
        },
        "recent_activity": recent_activity[:10],
    }
