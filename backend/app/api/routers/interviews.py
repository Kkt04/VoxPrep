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

from app.api.deps import audit, current_user, require_roles
from app.core.config import get_settings
from app.core.db import get_db
from app.models.entities import (
    InterviewBookmark,
    InterviewNote,
    InterviewSession,
    InterviewTurn,
    JobDescription,
    ModelRecord,
    ModelVersion,
    ResumeClaim,
    ResumeDocument,
    User,
)
from app.services.audio.speech_analytics import analyze_speech, compute_waveform_peaks
from app.services.evaluation.metrics import cer, wer
from app.services.interview.evaluator import evaluate_turn_answer, generate_session_questions, synthesize_report
from app.services.speech.adapters import get_adapter

router = APIRouter(prefix="/api/interviews", tags=["interviews"])


def _registered_asr_config(db: Session, provider: str) -> tuple[dict, str]:
    """Use the config of the registered, enabled model version for this provider (baseline first),
    so interview ASR matches what the ML Lab benchmarks. Falls back to adapter defaults."""
    mv = db.scalar(
        select(ModelVersion)
        .join(ModelRecord, ModelVersion.model_id == ModelRecord.id)
        .where(ModelRecord.provider == provider, ModelVersion.enabled.is_(True))
        .order_by(ModelVersion.is_baseline.desc(), ModelVersion.id.desc())
    )
    if not mv:
        return {}, provider
    return dict(mv.config or {}), f"{provider}#v{mv.id}"[:40]
ALLOWED_AUDIO_EXT = {".wav", ".flac", ".mp3"}
VALID_MODES = {
    "technical",
    "project_deep_dive",
    "dsa",
    "hr",
    "system_design",
    "resume_based",
    "stress",
    "rapid_fire",
}


class ModeSpecIn(BaseModel):
    mode: str = "technical"
    count: int = Field(default=2, ge=1, le=10)
    duration_minutes: int = Field(default=10, ge=1, le=60)


class CreateInterviewIn(BaseModel):
    title: str = Field(default="", max_length=200)
    target_role: str = Field(min_length=2, max_length=140)
    difficulty: str = "intermediate"
    question_count: int = Field(default=5, ge=1, le=15)
    modes: list[ModeSpecIn] = Field(default_factory=list)
    interviewer_persona: str = Field(default="structured_panel", max_length=60)
    interview_language: str = Field(default="English", max_length=40)
    planned_duration_minutes: int = Field(default=20, ge=5, le=120)
    resume_id: int | None = None
    job_description_id: int | None = None
    focus_topics: list[str] = Field(default_factory=list)
    selected_claim_ids: list[int] = Field(default_factory=list)


def _turn_dict(
    t: InterviewTurn,
    include_waveform: bool = False,
    bookmarks_map: dict[int, InterviewBookmark] | None = None,
    notes_map: dict[int, list[InterviewNote]] | None = None,
) -> dict:
    waveform_peaks = []
    if include_waveform and t.audio_path and os.path.isfile(t.audio_path):
        try:
            waveform_peaks = compute_waveform_peaks(t.audio_path)
        except Exception:
            waveform_peaks = []
    bm = bookmarks_map.get(t.id) if bookmarks_map else None
    t_notes = notes_map.get(t.id, []) if notes_map else []
    return {
        "id": t.id,
        "session_id": t.session_id,
        "turn_index": t.turn_index,
        "is_followup": t.is_followup,
        "parent_turn_id": t.parent_turn_id,
        "interview_mode": t.interview_mode,
        "question_text": t.question_text,
        "topic": t.topic,
        "difficulty": t.difficulty,
        "grounded_in": t.grounded_in,
        "expected_concepts": t.expected_concepts,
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
        "speech_duration_s": t.speech_duration_s,
        "silence_duration_s": t.silence_duration_s,
        "filler_count": t.filler_count,
        "filler_words": t.filler_words,
        "repeated_phrases": t.repeated_phrases,
        "avg_pause_s": t.avg_pause_s,
        "audio_quality_status": t.audio_quality_status,
        "audio_analysis": t.audio_analysis,
        "word_timestamps": t.word_timestamps,
        "waveform_peaks": waveform_peaks,
        "technical_score": t.technical_score,
        "communication_score": t.communication_score,
        "overall_score": t.overall_score,
        "rubric_scores": t.rubric_scores,
        "correct_concepts": t.correct_concepts,
        "missing_concepts": t.missing_concepts,
        "incorrect_statements": t.incorrect_statements,
        "explanation_gap": t.explanation_gap,
        "transcript_evidence": t.transcript_evidence,
        "suggested_answer": t.suggested_answer,
        "feedback": t.feedback,
        "prompt_version": t.prompt_version,
        "model_identifier": t.model_identifier,
        "evaluation_mode": t.evaluation_mode,
        "human_review_score": t.human_review_score,
        "human_review_comment": t.human_review_comment,
        "bookmarked": bool(bm),
        "needs_revision": bm.needs_revision if bm else False,
        "notes": [
            {"id": n.id, "timestamp_s": n.timestamp_s, "note_text": n.note_text, "created_at": n.created_at.isoformat()}
            for n in t_notes
        ],
        "created_at": t.created_at.isoformat(),
        "answered_at": t.answered_at.isoformat() if t.answered_at else None,
    }


def _session_dict(
    s: InterviewSession,
    include_turns: bool = False,
    db: Session | None = None,
) -> dict:
    turns = s.turns or []
    answered = sum(1 for t in turns if t.answered_at is not None)
    has_recording = any(bool(t.audio_path) for t in turns)
    out = {
        "id": s.id,
        "user_id": s.user_id,
        "title": s.title,
        "target_role": s.target_role,
        "difficulty": s.difficulty,
        "status": s.status,
        "modes": s.modes,
        "interviewer_persona": s.interviewer_persona,
        "interview_language": s.interview_language,
        "planned_duration_minutes": s.planned_duration_minutes,
        "rubric_version": s.rubric_version,
        "prompt_version": s.prompt_version,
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
        bm_map: dict[int, InterviewBookmark] = {}
        notes_map: dict[int, list[InterviewNote]] = {}
        if db is not None:
            for bm in db.scalars(select(InterviewBookmark).where(InterviewBookmark.session_id == s.id)).all():
                bm_map[bm.turn_id] = bm
            for note in db.scalars(
                select(InterviewNote).where(InterviewNote.session_id == s.id).order_by(InterviewNote.timestamp_s.asc())
            ).all():
                notes_map.setdefault(note.turn_id, []).append(note)
        out["turns"] = [_turn_dict(t, include_waveform=True, bookmarks_map=bm_map, notes_map=notes_map) for t in turns]
    return out


def _get_session_for(db: Session, user: User, session_id: int, allow_reviewer: bool = False) -> InterviewSession:
    s = db.get(InterviewSession, session_id)
    if not s:
        raise HTTPException(404, "Interview session not found")
    if s.user_id != user.id and not (allow_reviewer and user.role in ("reviewer", "admin")):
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


@router.get("/compare")
def compare_interviews(
    session_a: int,
    session_b: int,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    sa = _get_session_for(db, user, session_a)
    sb = _get_session_for(db, user, session_b)

    def _agg_session(s: InterviewSession) -> dict:
        answered = [t for t in (s.turns or []) if t.answered_at is not None]
        rubric_keys = [
            "technical_correctness",
            "relevance",
            "completeness",
            "conceptual_understanding",
            "logical_reasoning",
            "problem_solving",
            "explanation_quality",
            "communication_clarity",
        ]
        rubric_avg: dict[str, float | None] = {}
        for rk in rubric_keys:
            vals = [float(t.rubric_scores[rk]) for t in answered if isinstance(t.rubric_scores, dict) and rk in t.rubric_scores]
            rubric_avg[rk] = round(sum(vals) / len(vals), 2) if vals else None
        wpms = [float(t.speaking_rate_wpm) for t in answered if t.speaking_rate_wpm is not None]
        pauses = [float(t.avg_pause_s) for t in answered if t.avg_pause_s is not None]
        fillers = sum(int(t.filler_count or 0) for t in answered)
        return {
            "id": s.id,
            "title": s.title,
            "target_role": s.target_role,
            "rubric_version": s.rubric_version,
            "technical_score": s.technical_score,
            "communication_score": s.communication_score,
            "avg_wpm": round(sum(wpms) / len(wpms), 1) if wpms else None,
            "total_fillers": fillers,
            "avg_pause_s": round(sum(pauses) / len(pauses), 2) if pauses else None,
            "rubric_averages": rubric_avg,
        }

    agg_a, agg_b = _agg_session(sa), _agg_session(sb)
    compatible = sa.rubric_version == sb.rubric_version
    return {
        "session_a": agg_a,
        "session_b": agg_b,
        "rubric_compatible": compatible,
        "compatibility_note": "" if compatible else f"Rubric versions differ ({sa.rubric_version} vs {sb.rubric_version}); compare sub-dimensions carefully.",
        "deltas": {
            "technical_score": round((agg_b["technical_score"] or 0) - (agg_a["technical_score"] or 0), 1)
            if agg_a["technical_score"] is not None and agg_b["technical_score"] is not None
            else None,
            "communication_score": round((agg_b["communication_score"] or 0) - (agg_a["communication_score"] or 0), 1)
            if agg_a["communication_score"] is not None and agg_b["communication_score"] is not None
            else None,
            "fillers": agg_b["total_fillers"] - agg_a["total_fillers"],
        },
    }


@router.get("/question-history")
def question_attempt_history(
    topic: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    stmt = (
        select(InterviewTurn, InterviewSession.title)
        .join(InterviewSession, InterviewTurn.session_id == InterviewSession.id)
        .where(InterviewSession.user_id == user.id, InterviewTurn.answered_at.is_not(None))
    )
    if topic:
        stmt = stmt.where(InterviewTurn.topic.ilike(f"%{topic}%"))
    rows = db.execute(stmt.order_by(InterviewTurn.answered_at.asc())).all()
    return [
        {
            "turn_id": t.id,
            "session_id": t.session_id,
            "session_title": title,
            "topic": t.topic,
            "interview_mode": t.interview_mode,
            "question_text": t.question_text,
            "technical_score": t.technical_score,
            "communication_score": t.communication_score,
            "rubric_scores": t.rubric_scores,
            "speaking_rate_wpm": t.speaking_rate_wpm,
            "filler_count": t.filler_count,
            "has_audio": bool(t.audio_path),
            "answered_at": t.answered_at.isoformat() if t.answered_at else None,
        }
        for t, title in rows
    ]


@router.post("", status_code=201)
def create_interview(body: CreateInterviewIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if body.difficulty not in ("easy", "intermediate", "hard"):
        raise HTTPException(422, "difficulty must be easy, intermediate, or hard")

    modes_list = [m.model_dump() for m in body.modes] if body.modes else [{"mode": "technical", "count": body.question_count, "duration_minutes": body.planned_duration_minutes}]
    for m in modes_list:
        if m["mode"] not in VALID_MODES:
            raise HTTPException(422, f"Unknown interview mode '{m['mode']}'")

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

    claims = []
    if body.selected_claim_ids:
        claims = db.scalars(
            select(ResumeClaim).where(ResumeClaim.id.in_(body.selected_claim_ids), ResumeClaim.user_id == user.id)
        ).all()
    elif resume:
        claims = db.scalars(select(ResumeClaim).where(ResumeClaim.resume_id == resume.id)).all()

    title = body.title.strip() or (f"{body.target_role} ({jd.company})" if jd and jd.company else f"{body.target_role} Mock Interview")
    questions, gen_mode, prompt_ver = generate_session_questions(
        db=db,
        target_role=body.target_role.strip(),
        difficulty=body.difficulty,
        n=sum(m["count"] for m in modes_list),
        resume_text=resume.extracted_text if resume else "",
        jd_text=jd.raw_text if jd else "",
        focus_topics=body.focus_topics,
        modes=modes_list,
        persona=body.interviewer_persona,
        language=body.interview_language,
        claims=claims,
    )

    session = InterviewSession(
        user_id=user.id,
        title=title,
        target_role=body.target_role.strip(),
        difficulty=body.difficulty,
        status="in_progress",
        modes=modes_list,
        interviewer_persona=body.interviewer_persona,
        interview_language=body.interview_language,
        planned_duration_minutes=body.planned_duration_minutes,
        rubric_version="v2.0",
        prompt_version=prompt_ver,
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
                interview_mode=q.get("interview_mode", "technical"),
                question_text=q["question"],
                topic=q["topic"],
                difficulty=q["difficulty"],
                grounded_in=q["grounded_in"],
                expected_concepts=q.get("expected_concepts", []),
                prompt_version=prompt_ver,
            )
        )
    db.commit()
    db.refresh(session)
    audit(db, user.id, "interview_started", f"interview:{session.id}", session.target_role)
    return _session_dict(session, include_turns=True, db=db)


@router.get("/{session_id}")
def get_interview(session_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = _get_session_for(db, user, session_id, allow_reviewer=True)
    return _session_dict(s, include_turns=True, db=db)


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
    if audio_path and asr_provider:
        try:
            mv_config, mv_label = _registered_asr_config(db, asr_provider)
            adapter = get_adapter(asr_provider, mv_config)
            asr_res = adapter.transcribe(audio_path)
            if asr_res.text.strip():
                resolved_transcript = asr_res.text.strip()
            used_provider = mv_label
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
        interview_mode=turn.interview_mode,
        expected_concepts_seed=turn.expected_concepts,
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
    turn.speech_duration_s = speech["speech_duration_s"]
    turn.silence_duration_s = speech["silence_duration_s"]
    turn.filler_count = speech["filler_count"]
    turn.filler_words = speech["filler_breakdown"]
    turn.repeated_phrases = speech["repeated_phrases"]
    turn.avg_pause_s = speech["avg_pause_s"]
    turn.audio_quality_status = speech["audio_quality_status"]
    turn.audio_analysis = speech["audio_analysis"] or {}
    turn.word_timestamps = speech["word_timestamps"]
    turn.technical_score = eval_res["technical_score"]
    turn.communication_score = eval_res["communication_score"]
    turn.overall_score = eval_res["overall_score"]
    turn.rubric_scores = eval_res["rubric_scores"]
    turn.correct_concepts = eval_res["correct_concepts"]
    turn.missing_concepts = eval_res["missing_concepts"]
    turn.incorrect_statements = eval_res["incorrect_statements"]
    turn.explanation_gap = eval_res["explanation_gap"]
    turn.transcript_evidence = eval_res["transcript_evidence"]
    turn.suggested_answer = eval_res["suggested_answer"]
    turn.feedback = eval_res["feedback"]
    turn.prompt_version = eval_res["prompt_version"]
    turn.model_identifier = eval_res["model_identifier"]
    turn.evaluation_mode = eval_res["evaluation_mode"]
    turn.answered_at = datetime.now(timezone.utc)

    # Update resume claim practice count if grounded in a claim
    if "Resume claim:" in (turn.grounded_in or "") and resume:
        for cl in resume.claims or []:
            if cl.title in turn.grounded_in:
                cl.practiced_count += 1
                if (eval_res["technical_score"] or 0) >= 75:
                    cl.verified_explained = True

    if audio_duration_s:
        session.duration_s = round(float(session.duration_s or 0.0) + audio_duration_s, 1)
    else:
        session.duration_s = round(float(session.duration_s or 0.0) + max(30.0, len(final_answer.split()) * 0.5), 1)

    followup_turn = None
    fu_text = eval_res.get("followup_question")
    if fu_text and allow_fu:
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
            interview_mode=turn.interview_mode,
            question_text=fu_text,
            topic=turn.topic,
            difficulty=turn.difficulty,
            grounded_in=f"Adaptive follow-up to turn {turn.turn_index}",
            expected_concepts=eval_res["missing_concepts"][:3],
            prompt_version=eval_res["prompt_version"],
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
    session = _get_session_for(db, user, session_id, allow_reviewer=True)
    turn = db.get(InterviewTurn, turn_id)
    if not turn or turn.session_id != session.id or not turn.audio_path or not os.path.isfile(turn.audio_path):
        raise HTTPException(404, "Audio recording not found")
    return FileResponse(turn.audio_path, filename=turn.audio_filename or f"turn_{turn.id}.wav")


# ---------- Replay Studio: Notes, Bookmarks & Reviewer Feedback ----------
class NoteIn(BaseModel):
    turn_id: int
    timestamp_s: float = Field(default=0.0, ge=0)
    note_text: str = Field(min_length=1, max_length=2000)


@router.post("/{session_id}/notes", status_code=201)
def add_note(session_id: int, body: NoteIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    session = _get_session_for(db, user, session_id)
    turn = db.get(InterviewTurn, body.turn_id)
    if not turn or turn.session_id != session.id:
        raise HTTPException(404, "Interview turn not found")
    note = InterviewNote(
        user_id=user.id,
        session_id=session.id,
        turn_id=turn.id,
        timestamp_s=body.timestamp_s,
        note_text=body.note_text.strip(),
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    return {"id": note.id, "turn_id": note.turn_id, "timestamp_s": note.timestamp_s, "note_text": note.note_text, "created_at": note.created_at.isoformat()}


@router.delete("/{session_id}/notes/{note_id}")
def delete_note(session_id: int, note_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    _get_session_for(db, user, session_id)
    note = db.get(InterviewNote, note_id)
    if not note or note.session_id != session_id or note.user_id != user.id:
        raise HTTPException(404, "Note not found")
    db.delete(note)
    db.commit()
    return {"deleted": True}


class BookmarkIn(BaseModel):
    turn_id: int
    label: str = Field(default="Key Answer", max_length=120)
    needs_revision: bool = False


@router.post("/{session_id}/bookmarks")
def upsert_bookmark(session_id: int, body: BookmarkIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    session = _get_session_for(db, user, session_id)
    turn = db.get(InterviewTurn, body.turn_id)
    if not turn or turn.session_id != session.id:
        raise HTTPException(404, "Interview turn not found")
    bm = db.scalar(select(InterviewBookmark).where(InterviewBookmark.user_id == user.id, InterviewBookmark.turn_id == turn.id))
    if not bm:
        bm = InterviewBookmark(user_id=user.id, session_id=session.id, turn_id=turn.id)
        db.add(bm)
    bm.label = body.label.strip() or "Key Answer"
    bm.needs_revision = body.needs_revision
    db.commit()
    db.refresh(bm)
    return {"id": bm.id, "turn_id": bm.turn_id, "label": bm.label, "needs_revision": bm.needs_revision}


@router.delete("/{session_id}/bookmarks/{turn_id}")
def delete_bookmark(session_id: int, turn_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    _get_session_for(db, user, session_id)
    bm = db.scalar(select(InterviewBookmark).where(InterviewBookmark.user_id == user.id, InterviewBookmark.turn_id == turn_id))
    if not bm:
        raise HTTPException(404, "Bookmark not found")
    db.delete(bm)
    db.commit()
    return {"deleted": True}


class HumanReviewIn(BaseModel):
    human_review_score: float = Field(ge=0, le=100)
    human_review_comment: str = Field(min_length=2, max_length=2000)


@router.patch("/{session_id}/turns/{turn_id}/review")
def reviewer_grade_turn(
    session_id: int,
    turn_id: int,
    body: HumanReviewIn,
    db: Session = Depends(get_db),
    reviewer: User = Depends(require_roles("reviewer", "admin")),
):
    session = _get_session_for(db, reviewer, session_id, allow_reviewer=True)
    turn = db.get(InterviewTurn, turn_id)
    if not turn or turn.session_id != session.id:
        raise HTTPException(404, "Interview turn not found")
    if session.user_id == reviewer.id:
        raise HTTPException(403, "Reviewers cannot review their own interview turns")
    turn.human_review_score = body.human_review_score
    turn.human_reviewer_id = reviewer.id
    turn.human_review_comment = body.human_review_comment.strip()
    db.commit()
    audit(db, reviewer.id, "turn_human_review", f"turn:{turn.id}", f"score={body.human_review_score}")
    return {
        "turn_id": turn.id,
        "human_review_score": turn.human_review_score,
        "human_review_comment": turn.human_review_comment,
    }


@router.post("/{session_id}/complete")
def complete_interview(session_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    session = _get_session_for(db, user, session_id)
    if session.status == "completed":
        return _session_dict(session, include_turns=True, db=db)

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
        by_topic.setdefault(t.topic, []).append(float(t.technical_score or 0.0))
    skill_scores = {topic: round(sum(vals) / len(vals), 1) for topic, vals in by_topic.items()}

    report = synthesize_report(
        db=db,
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
        started = session.started_at.replace(tzinfo=timezone.utc) if session.started_at.tzinfo is None else session.started_at
        session.duration_s = round(max(60.0, (now_dt - started).total_seconds()), 1)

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

    audit(db, user.id, "interview_completed", f"interview:{session.id}", f"tech={tech_avg},comm={comm_avg}")
    audit(db, user.id, "report_generated", f"interview:{session.id}", session.title)
    return _session_dict(session, include_turns=True, db=db)


@router.get("/{session_id}/report")
def get_interview_report(
    session_id: int,
    format: str = Query(default="json"),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    s = _get_session_for(db, user, session_id, allow_reviewer=True)
    data = _session_dict(s, include_turns=True, db=db)
    if format == "md":
        lines = [
            f"# VoxPrep AI Evaluation Report — {s.title}",
            f"- **Role:** {s.target_role} | **Difficulty:** {s.difficulty} | **Language:** {s.interview_language}",
            f"- **Technical Evaluation:** {s.technical_score}/100 | **Speech & Communication:** {s.communication_score}/100",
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
            lines.append(f"### Q{t['turn_index']} [{t['interview_mode']}] ({t['topic']}) — Tech: {t['technical_score']} | Comm: {t['communication_score']}")
            lines.append(f"**Question:** {t['question_text']}")
            lines.append(f"**Answer/Transcript:** {t['answer_text'] or t['transcript_text'] or 'Not answered'}")
            lines.append(f"**Correct Concepts:** {', '.join(t['correct_concepts']) or '—'}")
            lines.append(f"**Missing Concepts:** {', '.join(t['missing_concepts']) or '—'}")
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
