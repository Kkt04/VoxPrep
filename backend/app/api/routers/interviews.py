import os
import re
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session
import soundfile as sf

from app.api.deps import audit, current_user
from app.core.config import get_settings
from app.core.db import get_db
from app.models.entities import InterviewSession, InterviewTurn, JobDescription, ResumeDocument, User
from app.services.audio.speech_analytics import analyze_speech, compute_waveform_peaks
from app.services.evaluation.metrics import cer, wer
from app.services.interview.evaluator import evaluate_turn_answer, generate_session_questions, synthesize_report
from app.services.speech.adapters import get_adapter

router = APIRouter(prefix="/api/interviews", tags=["interviews"])
ALLOWED_AUDIO_EXT = {".wav", ".flac", ".mp3"}


class CreateInterviewIn(BaseModel):
    title: str = Field(default="", max_length=200)
    target_role: str = Field(min_length=2, max_length=140)
    difficulty: str = "intermediate"
    question_count: int = Field(default=5, ge=1, le=12)
    resume_id: int | None = None
    job_description_id: int | None = None
    focus_topics: list[str] = Field(default_factory=list)


def _turn_dict(t: InterviewTurn, include_waveform: bool = False) -> dict:
    waveform_peaks = []
    if include_waveform and t.audio_path and os.path.isfile(t.audio_path):
        try:
            waveform_peaks = compute_waveform_peaks(t.audio_path)
        except Exception:
            waveform_peaks = []
    return {
        "id": t.id,
        "session_id": t.session_id,
        "turn_index": t.turn_index,
        "is_followup": t.is_followup,
        "parent_turn_id": t.parent_turn_id,
        "question_text": t.question_text,
        "topic": t.topic,
        "difficulty": t.difficulty,
        "grounded_in": t.grounded_in,
        "answer_text": t.answer_text,
        "has_audio": bool(t.audio_path and os.path.isfile(t.audio_path)),
        "audio_filename": t.audio_filename,
        "audio_duration_s": t.audio_duration_s,
        "transcript_text": t.transcript_text,
        "reference_transcript": t.reference_transcript,
        "asr_provider": t.asr_provider,
        "wer": t.wer,
        "cer": t.cer,
        "speaking_rate_wpm": t.speaking_rate_wpm,
        "filler_count": t.filler_count,
        "filler_words": t.filler_words,
        "avg_pause_s": t.avg_pause_s,
        "audio_quality_status": t.audio_quality_status,
        "audio_analysis": t.audio_analysis,
        "waveform_peaks": waveform_peaks,
        "technical_score": t.technical_score,
        "communication_score": t.communication_score,
        "overall_score": t.overall_score,
        "feedback": t.feedback,
        "missing_concepts": t.missing_concepts,
        "evaluation_mode": t.evaluation_mode,
        "created_at": t.created_at.isoformat(),
        "answered_at": t.answered_at.isoformat() if t.answered_at else None,
    }


def _session_dict(s: InterviewSession, include_turns: bool = False) -> dict:
    turns = s.turns or []
    answered = sum(1 for t in turns if t.answered_at is not None)
    has_recording = any(bool(t.audio_path) for t in turns)
    out = {
        "id": s.id,
        "title": s.title,
        "target_role": s.target_role,
        "difficulty": s.difficulty,
        "status": s.status,
        "resume_id": s.resume_id,
        "job_description_id": s.job_description_id,
        "evaluation_mode": s.evaluation_mode,
        "started_at": s.started_at.isoformat(),
        "completed_at": s.completed_at.isoformat() if s.completed_at else None,
        "duration_s": round(float(s.duration_s or 0.0), 1),
        "overall_score": s.overall_score,
        "technical_score": s.technical_score,
        "communication_score": s.communication_score,
        "report_summary": s.report_summary,
        "strengths": s.strengths,
        "improvements": s.improvements,
        "recommended_topics": s.recommended_topics,
        "skill_scores": s.skill_scores,
        "question_count": len(turns),
        "answered_count": answered,
        "has_recording": has_recording,
    }
    if include_turns:
        out["turns"] = [_turn_dict(t, include_waveform=True) for t in turns]
    return out


def _get_session_for(db: Session, user: User, session_id: int) -> InterviewSession:
    s = db.get(InterviewSession, session_id)
    if not s or s.user_id != user.id:
        raise HTTPException(404, "Interview session not found")
    return s


@router.get("")
def list_interviews(
    status: str | None = None,
    difficulty: str | None = None,
    q: str | None = None,
    sort: str = "newest",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=15, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    stmt = select(InterviewSession).where(InterviewSession.user_id == user.id)
    if status:
        stmt = stmt.where(InterviewSession.status == status)
    if difficulty:
        stmt = stmt.where(InterviewSession.difficulty == difficulty)
    if q:
        stmt = stmt.where(or_(InterviewSession.title.ilike(f"%{q}%"), InterviewSession.target_role.ilike(f"%{q}%")))

    order_col = InterviewSession.started_at.desc()
    if sort == "oldest":
        order_col = InterviewSession.started_at.asc()
    elif sort == "score_desc":
        order_col = InterviewSession.overall_score.desc().nullslast()

    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(order_col).offset((page - 1) * page_size).limit(page_size)).all()
    return {"items": [_session_dict(s) for s in rows], "total": total, "page": page, "page_size": page_size}


@router.post("", status_code=201)
def create_interview(body: CreateInterviewIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if body.difficulty not in ("easy", "intermediate", "hard"):
        raise HTTPException(422, "difficulty must be easy, intermediate, or hard")

    resume = None
    if body.resume_id is not None:
        resume = db.get(ResumeDocument, body.resume_id)
        if not resume or resume.user_id != user.id:
            raise HTTPException(404, "Resume not found")
    else:
        resume = db.scalar(
            select(ResumeDocument)
            .where(ResumeDocument.user_id == user.id)
            .order_by(ResumeDocument.is_active.desc(), ResumeDocument.created_at.desc())
        )

    jd = None
    if body.job_description_id is not None:
        jd = db.get(JobDescription, body.job_description_id)
        if not jd or jd.user_id != user.id:
            raise HTTPException(404, "Job description not found")

    title = body.title.strip() or (f"{body.target_role} ({jd.company})" if jd and jd.company else f"{body.target_role} Mock Interview")
    questions, gen_mode = generate_session_questions(
        db=db,
        target_role=body.target_role.strip(),
        difficulty=body.difficulty,
        n=body.question_count,
        resume_text=resume.extracted_text if resume else "",
        jd_text=jd.raw_text if jd else "",
        focus_topics=body.focus_topics,
    )

    session = InterviewSession(
        user_id=user.id,
        title=title,
        target_role=body.target_role.strip(),
        difficulty=body.difficulty,
        status="in_progress",
        resume_id=resume.id if resume else None,
        job_description_id=jd.id if jd else None,
        evaluation_mode=gen_mode,
    )
    db.add(session)
    db.flush()

    for idx, q in enumerate(questions, start=1):
        db.add(
            InterviewTurn(
                session_id=session.id,
                turn_index=idx,
                question_text=q["question"],
                topic=q["topic"],
                difficulty=q["difficulty"],
                grounded_in=q["grounded_in"],
            )
        )
    db.commit()
    db.refresh(session)
    audit(db, user.id, "interview_started", f"interview:{session.id}", session.target_role)
    return _session_dict(session, include_turns=True)


@router.get("/{session_id}")
def get_interview(session_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = _get_session_for(db, user, session_id)
    return _session_dict(s, include_turns=True)


@router.post("/{session_id}/turns/{turn_id}/answer")
async def submit_turn_answer(
    session_id: int,
    turn_id: int,
    answer_text: str = Form(""),
    transcript_text: str = Form(""),
    reference_transcript: str = Form(""),
    asr_provider: str = Form(""),
    generate_followup: bool = Form(True),
    audio: UploadFile | None = File(None),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    session = _get_session_for(db, user, session_id)
    if session.status == "completed":
        raise HTTPException(409, "Interview session is already completed")
    turn = db.get(InterviewTurn, turn_id)
    if not turn or turn.session_id != session.id:
        raise HTTPException(404, "Interview turn not found")
    if turn.answered_at is not None:
        raise HTTPException(409, "This question has already been answered")

    settings = get_settings()
    audio_path = None
    audio_filename = None
    audio_duration_s = None
    used_provider = ""
    asr_note = None

    if audio is not None and audio.filename:
        ext = os.path.splitext(audio.filename)[1].lower()
        if ext not in ALLOWED_AUDIO_EXT:
            raise HTTPException(415, f"Unsupported audio format '{ext}'. Allowed: wav, flac, mp3")
        raw = await audio.read(settings.max_upload_mb * 1024 * 1024 + 1)
        if len(raw) > settings.max_upload_mb * 1024 * 1024:
            raise HTTPException(413, f"Audio exceeds {settings.max_upload_mb} MB")
        safe = re.sub(r"[^A-Za-z0-9_.-]", "_", os.path.basename(audio.filename))
        folder = os.path.join(settings.storage_dir, "interviews", str(session.id))
        os.makedirs(folder, exist_ok=True)
        audio_path = os.path.join(folder, f"turn_{turn.id}_{uuid.uuid4().hex[:8]}_{safe}")
        with open(audio_path, "wb") as f:
            f.write(raw)
        try:
            info = sf.info(audio_path)
            if info.frames == 0:
                raise ValueError("empty")
            audio_duration_s = round(float(info.duration), 3)
            audio_filename = safe
        except Exception:
            os.remove(audio_path)
            raise HTTPException(422, "Corrupted or undecodable audio recording")

    resolved_transcript = transcript_text.strip() or answer_text.strip()

    # Optional ASR transcription if requested and an adapter is configured
    if audio_path and asr_provider:
        try:
            adapter = get_adapter(asr_provider, {})
            asr_res = adapter.transcribe(audio_path)
            if asr_res.text.strip():
                resolved_transcript = asr_res.text.strip()
            used_provider = asr_provider
        except Exception as ex:
            asr_note = f"ASR ({asr_provider}) unavailable: {ex}"

    final_answer = answer_text.strip() or resolved_transcript
    if not final_answer and not audio_path:
        raise HTTPException(422, "Provide either an audio recording or a written/transcribed answer")

    speech = analyze_speech(audio_path, resolved_transcript or final_answer)

    wer_val = None
    cer_val = None
    ref_clean = reference_transcript.strip() or None
    if ref_clean and (resolved_transcript or final_answer):
        hyp = resolved_transcript or final_answer
        wer_val = round(wer(ref_clean, hyp), 4)
        cer_val = round(cer(ref_clean, hyp), 4)

    resume = db.get(ResumeDocument, session.resume_id) if session.resume_id else None
    jd = db.get(JobDescription, session.job_description_id) if session.job_description_id else None

    allow_fu = generate_followup and (not turn.is_followup)
    eval_res = evaluate_turn_answer(
        db=db,
        question=turn.question_text,
        topic=turn.topic,
        answer_text=final_answer or "(Audio submitted without transcript)",
        speech_metrics=speech,
        resume_summary=resume.summary if resume else "",
        jd_summary=jd.analysis_summary if jd else "",
        allow_followup=allow_fu,
    )

    turn.answer_text = final_answer
    turn.audio_path = audio_path
    turn.audio_filename = audio_filename
    turn.audio_duration_s = audio_duration_s
    turn.transcript_text = resolved_transcript
    turn.reference_transcript = ref_clean
    turn.asr_provider = used_provider
    turn.wer = wer_val
    turn.cer = cer_val
    turn.speaking_rate_wpm = speech["speaking_rate_wpm"]
    turn.filler_count = speech["filler_count"]
    turn.filler_words = speech["filler_breakdown"]
    turn.avg_pause_s = speech["avg_pause_s"]
    turn.audio_quality_status = speech["audio_quality_status"]
    turn.audio_analysis = speech["audio_analysis"] or {}
    turn.technical_score = eval_res["technical_score"]
    turn.communication_score = eval_res["communication_score"]
    turn.overall_score = eval_res["overall_score"]
    turn.feedback = eval_res["feedback"]
    turn.missing_concepts = eval_res["missing_concepts"]
    turn.evaluation_mode = eval_res["evaluation_mode"]
    turn.answered_at = datetime.now(timezone.utc)

    # Update session duration incrementally
    if audio_duration_s:
        session.duration_s = round(float(session.duration_s or 0.0) + audio_duration_s, 1)
    else:
        session.duration_s = round(float(session.duration_s or 0.0) + max(30.0, len(final_answer.split()) * 0.5), 1)

    followup_turn = None
    fu_text = eval_res.get("followup_question")
    if fu_text and allow_fu:
        # Shift later turn_index values so follow-up appears right after current turn
        later_turns = db.scalars(
            select(InterviewTurn)
            .where(InterviewTurn.session_id == session.id, InterviewTurn.turn_index > turn.turn_index)
            .order_by(InterviewTurn.turn_index.desc())
        ).all()
        for lt in later_turns:
            lt.turn_index += 1
        followup_turn = InterviewTurn(
            session_id=session.id,
            turn_index=turn.turn_index + 1,
            is_followup=True,
            parent_turn_id=turn.id,
            question_text=fu_text,
            topic=turn.topic,
            difficulty=turn.difficulty,
            grounded_in=f"Adaptive follow-up to turn {turn.turn_index}",
        )
        db.add(followup_turn)

    db.commit()
    db.refresh(turn)
    if followup_turn:
        db.refresh(followup_turn)

    return {
        "turn": _turn_dict(turn, include_waveform=True),
        "followup_turn": _turn_dict(followup_turn) if followup_turn else None,
        "asr_note": asr_note,
        "session_duration_s": session.duration_s,
    }


@router.get("/{session_id}/turns/{turn_id}/audio")
def stream_turn_audio(session_id: int, turn_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    session = _get_session_for(db, user, session_id)
    turn = db.get(InterviewTurn, turn_id)
    if not turn or turn.session_id != session.id or not turn.audio_path or not os.path.isfile(turn.audio_path):
        raise HTTPException(404, "Audio recording not found")
    return FileResponse(turn.audio_path, filename=turn.audio_filename or f"turn_{turn.id}.wav")


@router.post("/{session_id}/complete")
def complete_interview(session_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    session = _get_session_for(db, user, session_id)
    if session.status == "completed":
        return _session_dict(session, include_turns=True)

    turns = db.scalars(
        select(InterviewTurn).where(InterviewTurn.session_id == session.id).order_by(InterviewTurn.turn_index.asc())
    ).all()
    answered = [t for t in turns if t.answered_at is not None and t.overall_score is not None]
    if not answered:
        raise HTTPException(422, "Answer at least one question before completing the interview")

    tech_avg = round(sum(float(t.technical_score) for t in answered if t.technical_score is not None) / len(answered), 1)
    comm_avg = round(sum(float(t.communication_score) for t in answered if t.communication_score is not None) / len(answered), 1)
    overall_avg = round(sum(float(t.overall_score) for t in answered if t.overall_score is not None) / len(answered), 1)

    by_topic: dict[str, list[float]] = {}
    for t in answered:
        by_topic.setdefault(t.topic, []).append(float(t.overall_score))
    skill_scores = {topic: round(sum(vals) / len(vals), 1) for topic, vals in by_topic.items()}

    report = synthesize_report(
        title=session.title,
        target_role=session.target_role,
        turns=[
            {
                "turn_index": t.turn_index,
                "topic": t.topic,
                "overall_score": t.overall_score,
                "technical_score": t.technical_score,
                "communication_score": t.communication_score,
                "missing_concepts": t.missing_concepts,
                "feedback": t.feedback,
            }
            for t in answered
        ],
    )

    now_dt = datetime.now(timezone.utc)
    if not session.duration_s:
        elapsed = (now_dt - session.started_at.replace(tzinfo=timezone.utc) if session.started_at.tzinfo is None else now_dt - session.started_at).total_seconds()
        session.duration_s = round(max(60.0, elapsed), 1)

    session.status = "completed"
    session.completed_at = now_dt
    session.technical_score = tech_avg
    session.communication_score = comm_avg
    session.overall_score = overall_avg
    session.skill_scores = skill_scores
    session.report_summary = report["report_summary"]
    session.strengths = report["strengths"]
    session.improvements = report["improvements"]
    session.recommended_topics = report["recommended_topics"]
    session.evaluation_mode = report["evaluation_mode"]
    db.commit()
    db.refresh(session)

    audit(db, user.id, "interview_completed", f"interview:{session.id}", f"score={overall_avg}")
    audit(db, user.id, "report_generated", f"interview:{session.id}", session.title)
    return _session_dict(session, include_turns=True)


@router.get("/{session_id}/report")
def get_interview_report(
    session_id: int,
    format: str = Query(default="json"),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    s = _get_session_for(db, user, session_id)
    data = _session_dict(s, include_turns=True)
    if format == "md":
        lines = [
            f"# VoxPrep AI Evaluation Report — {s.title}",
            f"- **Role:** {s.target_role} | **Difficulty:** {s.difficulty} | **Status:** {s.status}",
            f"- **Overall Score:** {s.overall_score} | **Technical:** {s.technical_score} | **Communication:** {s.communication_score}",
            f"- **Summary:** {s.report_summary}",
            "",
            "## Strengths",
            *[f"- {item}" for item in (s.strengths or [])],
            "",
            "## Improvements",
            *[f"- {item}" for item in (s.improvements or [])],
            "",
            "## Question-by-Question Breakdown",
        ]
        for t in data["turns"]:
            lines.append(f"### Q{t['turn_index']} ({t['topic']}) — Score: {t['overall_score']}")
            lines.append(f"**Question:** {t['question_text']}")
            lines.append(f"**Answer/Transcript:** {t['answer_text'] or t['transcript_text'] or 'Not answered'}")
            lines.append(f"**Speech:** WPM={t['speaking_rate_wpm']}, Fillers={t['filler_count']}, Quality={t['audio_quality_status']}")
            lines.append(f"**Feedback:** {t['feedback']}")
            lines.append("")
        return Response(
            "\n".join(lines),
            media_type="text/markdown",
            headers={"Content-Disposition": f'attachment; filename="voxprep-report-{s.id}.md"'},
        )
    return data


@router.delete("/{session_id}")
def delete_interview(session_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = _get_session_for(db, user, session_id)
    for t in s.turns:
        if t.audio_path and os.path.isfile(t.audio_path):
            os.remove(t.audio_path)
    db.delete(s)
    db.commit()
    audit(db, user.id, "interview_deleted", f"interview:{session_id}")
    return {"deleted": True}
