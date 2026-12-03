import csv, hashlib, io, os, re, uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
import soundfile as sf

from app.api.deps import audit, current_user, get_dataset_for, require_roles
from app.core.config import get_settings, is_demo_auth_enabled
from app.core.db import get_db
from app.core.ratelimit import client_ip, enforce, failed_login_limiter, register_limiter
from app.core.security import create_token, hash_password, verify_password
from app.models.entities import (Annotation, Dataset, DatasetSample, Experiment, ExperimentResult, ModelRecord,
                                 ModelVersion, RegressionReport, User, AuditLog)
from app.services.audio.analysis import AudioError, analyze
from app.services.audio.speech_analytics import analyze_speech, compare_transcripts, compute_waveform_peaks
from app.services.evaluation.metrics import cer, cohens_kappa, compare_runs, wer
from app.services.llm.groq_service import GroqService, LLMUnavailable
from app.services.speech.adapters import get_adapter

router = APIRouter(prefix="/api")
ALLOWED_EXT = {".wav", ".flac", ".mp3"}
LABELS = {"silence", "clipping", "background_noise", "distortion", "asr_error", "missing_speech",
          "repeated_speech", "unnatural_pause", "audio_dropout", "language_mismatch"}


# ---------- auth ----------
class RegisterIn(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    email: str = Field(min_length=3, max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str
    remember_me: bool = False


@router.post("/auth/register", status_code=201)
def register(body: RegisterIn, request: Request, db: Session = Depends(get_db)):
    # Public registration always creates a candidate; roles are changed only by admins.
    ip = client_ip(request)
    enforce(register_limiter, ip)
    register_limiter.hit(ip)
    u = User(email=body.email.lower(), name=body.name, password_hash=hash_password(body.password), role="candidate")
    db.add(u)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Email already registered")
    audit(db, u.id, "register", f"user:{u.id}")
    return {"id": u.id, "email": u.email, "role": u.role}


@router.post("/auth/login")
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    key = f"{client_ip(request)}|{body.email.lower()}"
    enforce(failed_login_limiter, key)
    u = db.scalar(select(User).where(User.email == body.email.lower()))
    if not u or not u.is_active or not verify_password(body.password, u.password_hash):
        failed_login_limiter.hit(key)
        audit(db, u.id if u else None, "login_failed", body.email.lower())
        raise HTTPException(401, "Invalid credentials")
    failed_login_limiter.reset(key)
    audit(db, u.id, "login", f"user:{u.id}")
    expires = 60 * 24 * 7 if body.remember_me else None
    return {"access_token": create_token(u.id, u.role, expires_minutes=expires), "token_type": "bearer", "role": u.role}


@router.get("/auth/demo-accounts")
def demo_accounts():
    """Return local development demo credentials ONLY when APP_ENV is non-prod and ENABLE_DEMO_AUTH=1."""
    s = get_settings()
    if not is_demo_auth_enabled(s):
        raise HTTPException(404, "Not found")
    from app.services.workspace.seed import DEMO_ACCOUNTS
    return {
        "enabled": True,
        "accounts": [
            {"role": role, "name": name, "email": email, "password": s.demo_user_password}
            for email, name, role in DEMO_ACCOUNTS
        ],
    }


@router.get("/auth/me")
def me(user: User = Depends(current_user)):
    return {"id": user.id, "email": user.email, "name": user.name, "role": user.role}


@router.post("/auth/logout")
def logout(db: Session = Depends(get_db), user: User = Depends(current_user)):
    audit(db, user.id, "logout", f"user:{user.id}")
    return {"logged_out": True}


class RoleIn(BaseModel):
    role: str


@router.patch("/admin/users/{user_id}/role")
def set_role(user_id: int, body: RoleIn, db: Session = Depends(get_db), admin: User = Depends(require_roles("admin"))):
    if body.role not in ("candidate", "reviewer", "admin"):
        raise HTTPException(422, "Invalid role")
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "User not found")
    u.role = body.role
    db.commit()
    audit(db, admin.id, "set_role", f"user:{user_id}", body.role)
    return {"id": u.id, "role": u.role}


@router.get("/admin/audit-logs")
def audit_logs(
    action: str | None = None,
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("admin")),
):
    stmt = select(AuditLog)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    rows = db.scalars(stmt.order_by(AuditLog.id.desc()).offset(offset).limit(limit)).all()
    return [
        {"id": r.id, "user_id": r.user_id, "action": r.action, "resource": r.resource, "detail": r.detail, "at": r.created_at.isoformat()}
        for r in rows
    ]


# ---------- datasets ----------
class DatasetIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = ""


def _sample_dict(s: DatasetSample):
    return {"id": s.id, "filename": s.filename, "duration_s": s.duration_s, "sample_rate": s.sample_rate,
            "channels": s.channels, "file_size": s.file_size, "language": s.language, "condition": s.condition,
            "has_reference": bool(s.reference_text)}


@router.post("/datasets", status_code=201)
def create_dataset(body: DatasetIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    ds = Dataset(owner_id=user.id, name=body.name, description=body.description)
    db.add(ds); db.commit()
    audit(db, user.id, "dataset_create", f"dataset:{ds.id}")
    return {"id": ds.id, "name": ds.name, "version": ds.version}


@router.get("/datasets")
def list_datasets(db: Session = Depends(get_db), user: User = Depends(current_user)):
    q = select(Dataset).where(Dataset.deleted_at.is_(None))
    if user.role == "candidate":
        q = q.where(Dataset.owner_id == user.id)
    return [{"id": d.id, "name": d.name, "version": d.version} for d in db.scalars(q).all()]


@router.delete("/datasets/{dataset_id}")
def delete_dataset(dataset_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    ds = get_dataset_for(db, user, dataset_id)
    if ds.owner_id != user.id and user.role != "admin":
        raise HTTPException(403, "Only the owner or an admin can delete")
    ds.deleted_at = datetime.now(timezone.utc)  # soft delete
    db.commit()
    audit(db, user.id, "dataset_delete", f"dataset:{ds.id}")
    return {"deleted": True}


@router.post("/datasets/{dataset_id}/samples", status_code=201)
async def upload_sample(dataset_id: int, file: UploadFile = File(...), reference_text: str = Form(""),
                        language: str = Form(""), condition: str = Form(""),
                        db: Session = Depends(get_db), user: User = Depends(current_user)):
    ds = get_dataset_for(db, user, dataset_id)
    s = get_settings()
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(415, f"Unsupported file type '{ext}'. Allowed: wav, flac, mp3")
    raw = await file.read(s.max_upload_mb * 1024 * 1024 + 1)
    if len(raw) > s.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"File exceeds {s.max_upload_mb} MB")
    sha = hashlib.sha256(raw).hexdigest()
    if db.scalar(select(DatasetSample).where(DatasetSample.dataset_id == ds.id, DatasetSample.sha256 == sha)):
        raise HTTPException(409, "Duplicate audio file in this dataset")
    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", os.path.basename(file.filename or "audio"))
    folder = os.path.join(s.storage_dir, "datasets", str(ds.id))
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"{uuid.uuid4().hex}_{safe}")
    with open(path, "wb") as f:
        f.write(raw)
    try:
        info = sf.info(path)
        if info.frames == 0:
            raise ValueError("empty audio")
    except Exception:
        os.remove(path)
        raise HTTPException(422, "Corrupted or undecodable audio file")
    sample = DatasetSample(dataset_id=ds.id, filename=safe, path=path, sha256=sha, duration_s=round(info.duration, 3),
                           sample_rate=info.samplerate, channels=info.channels, file_size=len(raw), language=language,
                           condition=condition, reference_text=reference_text.strip() or None)
    db.add(sample)
    ds.version += 1
    db.commit()
    audit(db, user.id, "sample_upload", f"sample:{sample.id}")
    return _sample_dict(sample) | {"dataset_version": ds.version}


@router.get("/datasets/{dataset_id}/samples")
def list_samples(dataset_id: int, language: str | None = None, condition: str | None = None,
                 db: Session = Depends(get_db), user: User = Depends(current_user)):
    ds = get_dataset_for(db, user, dataset_id)
    q = select(DatasetSample).where(DatasetSample.dataset_id == ds.id)
    if language:
        q = q.where(DatasetSample.language == language)
    if condition:
        q = q.where(DatasetSample.condition == condition)
    return [_sample_dict(s) for s in db.scalars(q).all()]


@router.get("/datasets/{dataset_id}/export.csv")
def export_csv(dataset_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    ds = get_dataset_for(db, user, dataset_id)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "filename", "duration_s", "sample_rate", "channels", "file_size", "language", "condition", "reference_text", "sha256"])
    for s in db.scalars(select(DatasetSample).where(DatasetSample.dataset_id == ds.id)).all():
        w.writerow([s.id, s.filename, s.duration_s, s.sample_rate, s.channels, s.file_size, s.language, s.condition, s.reference_text or "", s.sha256])
    return Response(buf.getvalue(), media_type="text/csv")


def _sample_for(db, user, sample_id) -> DatasetSample:
    s = db.get(DatasetSample, sample_id)
    if not s:
        raise HTTPException(404, "Sample not found")
    get_dataset_for(db, user, s.dataset_id)  # raises 404 if not allowed
    return s


@router.get("/samples/{sample_id}/analysis")
def sample_analysis(sample_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = _sample_for(db, user, sample_id)
    try:
        return analyze(s.path)
    except AudioError as e:
        raise HTTPException(422, str(e))


@router.get("/samples/{sample_id}/audio")
def sample_audio(sample_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = _sample_for(db, user, sample_id)
    return FileResponse(s.path, filename=s.filename)


@router.get("/samples/{sample_id}/waveform")
def sample_waveform(sample_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = _sample_for(db, user, sample_id)
    try:
        analysis = analyze(s.path)
        peaks = compute_waveform_peaks(s.path)
    except AudioError as e:
        raise HTTPException(422, str(e))
    speech = analyze_speech(s.path, s.reference_text or "")
    return {
        "sample": _sample_dict(s) | {"reference_text": s.reference_text},
        "peaks": peaks,
        "analysis": analysis,
        "speech": {
            "speaking_rate_wpm": speech["speaking_rate_wpm"],
            "filler_count": speech["filler_count"],
            "avg_pause_s": speech["avg_pause_s"],
            "audio_quality_status": speech["audio_quality_status"],
        },
    }


@router.post("/speech/transcribe")
async def transcribe_speech(
    sample_id: int | None = Form(None),
    provider: str = Form("faster_whisper"),
    language: str = Form(""),
    reference_text: str = Form(""),
    file: UploadFile | None = File(None),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Transcribe a dataset sample or uploaded audio using a configured ASR provider and compute speech analytics."""
    settings = get_settings()
    cleanup_path = None
    audio_path = None
    ref_text = reference_text.strip() or None

    if sample_id is not None:
        s = _sample_for(db, user, sample_id)
        audio_path = s.path
        if not ref_text:
            ref_text = s.reference_text
        if not language:
            language = s.language
    elif file is not None and file.filename:
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in ALLOWED_EXT:
            raise HTTPException(415, f"Unsupported file type '{ext}'. Allowed: wav, flac, mp3")
        raw = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
        if len(raw) > settings.max_upload_mb * 1024 * 1024:
            raise HTTPException(413, f"File exceeds {settings.max_upload_mb} MB")
        folder = os.path.join(settings.storage_dir, "tmp")
        os.makedirs(folder, exist_ok=True)
        cleanup_path = os.path.join(folder, f"{uuid.uuid4().hex}{ext}")
        with open(cleanup_path, "wb") as f:
            f.write(raw)
        audio_path = cleanup_path
    else:
        raise HTTPException(422, "Provide either sample_id or an audio file")

    try:
        adapter = get_adapter(provider, {})
        res = adapter.transcribe(audio_path, language or None)
    except PermissionError as e:
        if cleanup_path and os.path.isfile(cleanup_path):
            os.remove(cleanup_path)
        raise HTTPException(403, str(e))
    except ValueError as e:
        if cleanup_path and os.path.isfile(cleanup_path):
            os.remove(cleanup_path)
        raise HTTPException(422, str(e))
    except Exception as e:
        if cleanup_path and os.path.isfile(cleanup_path):
            os.remove(cleanup_path)
        raise HTTPException(503, f"ASR provider '{provider}' unavailable: {e}")

    speech = analyze_speech(audio_path, res.text)
    wer_val = round(wer(ref_text, res.text), 4) if ref_text else None
    cer_val = round(cer(ref_text, res.text), 4) if ref_text else None
    diff = compare_transcripts(ref_text, res.text) if ref_text else None
    if cleanup_path and os.path.isfile(cleanup_path):
        os.remove(cleanup_path)

    return {
        "provider": provider,
        "transcript": res.text,
        "language": res.language,
        "latency_ms": res.latency_ms,
        "reference_text": ref_text,
        "wer": wer_val,
        "cer": cer_val,
        "transcript_diff": diff,
        "speech_analytics": {
            "word_count": speech["word_count"],
            "speaking_rate_wpm": speech["speaking_rate_wpm"],
            "speech_duration_s": speech["speech_duration_s"],
            "silence_duration_s": speech["silence_duration_s"],
            "speech_to_silence_ratio": speech["speech_to_silence_ratio"],
            "filler_count": speech["filler_count"],
            "filler_breakdown": speech["filler_breakdown"],
            "repeated_phrases": speech["repeated_phrases"],
            "pause_count": speech["pause_count"],
            "avg_pause_s": speech["avg_pause_s"],
            "audio_quality_status": speech["audio_quality_status"],
            "word_timestamps": speech["word_timestamps"],
        },
    }


# ---------- models ----------
class ModelIn(BaseModel):
    name: str
    provider: str


class VersionIn(BaseModel):
    version: str
    config: dict = {}
    is_baseline: bool = False


@router.post("/models", status_code=201)
def register_model(body: ModelIn, db: Session = Depends(get_db), admin: User = Depends(require_roles("admin"))):
    from app.services.speech.adapters import REGISTRY
    if body.provider not in REGISTRY:
        raise HTTPException(422, f"Unknown provider. Available: {sorted(REGISTRY)}")
    m = ModelRecord(name=body.name, provider=body.provider)
    db.add(m)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Model name exists")
    audit(db, admin.id, "model_register", f"model:{m.id}")
    return {"id": m.id, "name": m.name, "provider": m.provider}


@router.post("/models/{model_id}/versions", status_code=201)
def add_version(model_id: int, body: VersionIn, db: Session = Depends(get_db), admin: User = Depends(require_roles("admin"))):
    if not db.get(ModelRecord, model_id):
        raise HTTPException(404, "Model not found")
    if body.is_baseline:
        for v in db.scalars(select(ModelVersion).where(ModelVersion.model_id == model_id)).all():
            v.is_baseline = False
    v = ModelVersion(model_id=model_id, version=body.version, config=body.config, is_baseline=body.is_baseline)
    db.add(v)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Version exists")
    audit(db, admin.id, "model_version_add", f"model_version:{v.id}")
    return {"id": v.id, "version": v.version}


@router.get("/models")
def list_models(db: Session = Depends(get_db), user: User = Depends(current_user)):
    return [{"id": m.id, "name": m.name, "provider": m.provider,
             "versions": [{"id": v.id, "version": v.version, "is_baseline": v.is_baseline, "enabled": v.enabled} for v in m.versions]}
            for m in db.scalars(select(ModelRecord)).all()]


# ---------- experiments ----------
class ExperimentIn(BaseModel):
    dataset_id: int
    model_a_version_id: int
    model_b_version_id: int | None = None


def _version(db, vid) -> ModelVersion:
    v = db.get(ModelVersion, vid)
    if not v or not v.enabled:
        raise HTTPException(404, f"Model version {vid} not found or disabled")
    return v


@router.post("/experiments", status_code=201)
def create_experiment(body: ExperimentIn, db: Session = Depends(get_db), user: User = Depends(require_roles("reviewer", "admin"))):
    ds = get_dataset_for(db, user, body.dataset_id)
    a = _version(db, body.model_a_version_id)
    b = _version(db, body.model_b_version_id) if body.model_b_version_id else None
    if b and a.model.provider == b.model.provider and a.config == b.config:
        raise HTTPException(422, "Model A and B are the same implementation/config; not a valid comparison")
    snap = {"dataset_version": ds.version,
            "models": {str(v.id): {"name": v.model.name, "provider": v.model.provider, "version": v.version, "config": v.config}
                       for v in filter(None, [a, b])},
            "sample_ids": [s.id for s in ds.samples]}
    e = Experiment(owner_id=user.id, dataset_id=ds.id, dataset_version=ds.version, model_a_version_id=a.id,
                   model_b_version_id=b.id if b else None, config=snap)
    db.add(e); db.commit()
    audit(db, user.id, "experiment_create", f"experiment:{e.id}")
    return {"id": e.id, "status": e.status, "dataset_version": e.dataset_version}


def _experiment(db, user, eid) -> Experiment:
    e = db.get(Experiment, eid)
    if not e or (e.owner_id != user.id and user.role != "admin"):
        raise HTTPException(404, "Experiment not found")
    return e


@router.post("/experiments/{eid}/run")
def run_experiment(eid: int, db: Session = Depends(get_db), user: User = Depends(require_roles("reviewer", "admin"))):
    e = _experiment(db, user, eid)
    if e.status == "done":
        raise HTTPException(409, "Experiment already executed; create a new one to re-run")
    e.status = "running"; db.commit()
    for vid in filter(None, [e.model_a_version_id, e.model_b_version_id]):
        v = db.get(ModelVersion, vid)
        for sid in e.config["sample_ids"]:  # frozen snapshot -> identical audio for A and B
            s = db.get(DatasetSample, sid)
            r = ExperimentResult(experiment_id=e.id, sample_id=s.id, model_version_id=v.id, reference=s.reference_text)
            try:
                res = get_adapter(v.model.provider, v.config).transcribe(s.path, s.language or None)
                r.hypothesis, r.latency_ms = res.text, res.latency_ms
                if s.reference_text:  # WER/CER ONLY against a provided reference
                    r.wer, r.cer = wer(s.reference_text, res.text), cer(s.reference_text, res.text)
            except Exception as ex:
                r.failed, r.error = True, f"{type(ex).__name__}: {ex}"
            db.add(r)
    e.status = "done"; db.commit()
    audit(db, user.id, "experiment_run", f"experiment:{e.id}")
    return {"id": e.id, "status": e.status}


def _agg(rows):
    ok = [r for r in rows if not r.failed and r.wer is not None]
    return {"n": len(rows), "failures": sum(r.failed for r in rows),
            "mean_wer": sum(r.wer for r in ok) / len(ok) if ok else None,
            "mean_cer": sum(r.cer for r in ok) / len(ok) if ok else None,
            "mean_latency_ms": (sum(r.latency_ms for r in rows if r.latency_ms is not None) / max(1, sum(r.latency_ms is not None for r in rows)))}


@router.get("/experiments/{eid}/results")
def experiment_results(eid: int, db: Session = Depends(get_db), user: User = Depends(require_roles("reviewer", "admin"))):
    e = _experiment(db, user, eid)
    rows = db.scalars(select(ExperimentResult).where(ExperimentResult.experiment_id == e.id)).all()
    by = {}
    for r in rows:
        by.setdefault(r.model_version_id, []).append(r)
    return {"experiment": {"id": e.id, "status": e.status, "dataset_version": e.dataset_version, "config": e.config},
            "summary": {str(k): _agg(v) for k, v in by.items()},
            "results": [{"sample_id": r.sample_id, "model_version_id": r.model_version_id, "hypothesis": r.hypothesis,
                         "reference": r.reference, "wer": r.wer, "cer": r.cer, "latency_ms": r.latency_ms,
                         "failed": r.failed, "error": r.error} for r in rows]}


# ---------- regression ----------
class RegressionIn(BaseModel):
    dataset_id: int
    baseline_experiment_id: int
    baseline_version_id: int
    candidate_experiment_id: int
    candidate_version_id: int
    wer_threshold: float = 0.02
    latency_threshold_pct: float = 20.0
    failure_threshold: float = 0.05


def _rows(db, eid, vid):
    return [{"sample_id": r.sample_id, "wer": r.wer, "latency_ms": r.latency_ms, "failed": r.failed}
            for r in db.scalars(select(ExperimentResult).where(ExperimentResult.experiment_id == eid, ExperimentResult.model_version_id == vid)).all()]


@router.post("/regression", status_code=201)
def regression(body: RegressionIn, db: Session = Depends(get_db), user: User = Depends(require_roles("reviewer", "admin"))):
    get_dataset_for(db, user, body.dataset_id)
    be, ce = _experiment(db, user, body.baseline_experiment_id), _experiment(db, user, body.candidate_experiment_id)
    if be.dataset_id != body.dataset_id or ce.dataset_id != body.dataset_id:
        raise HTTPException(422, "Both experiments must be on the given dataset")
    if be.dataset_version != ce.dataset_version:
        raise HTTPException(422, "Experiments used different dataset versions; results are not comparable")
    res = compare_runs(_rows(db, be.id, body.baseline_version_id), _rows(db, ce.id, body.candidate_version_id),
                       body.wer_threshold, body.latency_threshold_pct, body.failure_threshold)
    rep = RegressionReport(dataset_id=body.dataset_id, baseline_version_id=body.baseline_version_id,
                           candidate_version_id=body.candidate_version_id, metrics=res, is_regression=res["is_regression"], created_by=user.id)
    db.add(rep); db.commit()
    audit(db, user.id, "regression_run", f"report:{rep.id}")
    return {"id": rep.id} | res


# ---------- annotations ----------
class AnnotationIn(BaseModel):
    sample_id: int
    label: str
    start_s: float = Field(ge=0)
    end_s: float = Field(ge=0)
    comment: str = ""


@router.post("/annotations", status_code=201)
def create_annotation(body: AnnotationIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = _sample_for(db, user, body.sample_id)
    if body.label not in LABELS:
        raise HTTPException(422, f"Unknown label. Allowed: {sorted(LABELS)}")
    if body.end_s < body.start_s or body.end_s > s.duration_s + 1e-3:
        raise HTTPException(422, f"Invalid time range (sample is {s.duration_s}s long)")
    a = Annotation(sample_id=s.id, author_id=user.id, label=body.label, start_s=body.start_s, end_s=body.end_s, comment=body.comment)
    db.add(a); db.commit()
    return {"id": a.id, "status": a.status}


@router.get("/samples/{sample_id}/annotations")
def list_annotations(sample_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = _sample_for(db, user, sample_id)
    return [{"id": a.id, "author_id": a.author_id, "label": a.label, "start_s": a.start_s, "end_s": a.end_s,
             "comment": a.comment, "status": a.status} for a in db.scalars(select(Annotation).where(Annotation.sample_id == s.id)).all()]


class ReviewIn(BaseModel):
    status: str


@router.patch("/annotations/{aid}/review")
def review_annotation(aid: int, body: ReviewIn, db: Session = Depends(get_db), user: User = Depends(require_roles("reviewer", "admin"))):
    if body.status not in ("approved", "rejected"):
        raise HTTPException(422, "status must be approved or rejected")
    a = db.get(Annotation, aid)
    if not a:
        raise HTTPException(404, "Annotation not found")
    if a.author_id == user.id:
        raise HTTPException(403, "Reviewers cannot approve their own annotations")
    a.status, a.reviewed_by = body.status, user.id
    db.commit()
    audit(db, user.id, "annotation_review", f"annotation:{a.id}", body.status)
    return {"id": a.id, "status": a.status}


@router.get("/annotations/agreement")
def agreement(author_a: int, author_b: int, db: Session = Depends(get_db), user: User = Depends(require_roles("reviewer", "admin"))):
    """Cohen's kappa on the first label each author gave per sample (samples labelled by both)."""
    def first(author):
        d = {}
        for a in db.scalars(select(Annotation).where(Annotation.author_id == author).order_by(Annotation.id)).all():
            d.setdefault(a.sample_id, a.label)
        return d
    fa, fb = first(author_a), first(author_b)
    common = sorted(set(fa) & set(fb))
    if len(common) < 2:
        return {"n_items": len(common), "kappa": None, "note": "Need at least 2 jointly labelled samples"}
    return {"n_items": len(common), "kappa": cohens_kappa([fa[s] for s in common], [fb[s] for s in common])}


# ---------- LLM ----------
class QuestionsIn(BaseModel):
    resume_summary: str = Field(min_length=20)
    jd_summary: str = Field(min_length=20)
    n: int = Field(default=5, ge=1, le=20)
    difficulty: str = "intermediate"


@router.post("/interview/questions")
def interview_questions(body: QuestionsIn, user: User = Depends(current_user)):
    try:
        return GroqService().generate_questions(body.resume_summary, body.jd_summary, body.n, body.difficulty).model_dump()
    except LLMUnavailable as e:
        raise HTTPException(503, str(e))


# ---------- ML Lab & QA List Endpoints ----------
@router.get("/experiments")
def list_experiments(
    status: str | None = None,
    dataset_id: int | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    stmt = select(Experiment)
    if user.role != "admin":
        stmt = stmt.where(Experiment.owner_id == user.id)
    if status:
        stmt = stmt.where(Experiment.status == status)
    if dataset_id:
        stmt = stmt.where(Experiment.dataset_id == dataset_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Experiment.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    ds_map = {d.id: d.name for d in db.scalars(select(Dataset)).all()}
    items = []
    for e in rows:
        res_rows = db.scalars(select(ExperimentResult).where(ExperimentResult.experiment_id == e.id)).all()
        by = {}
        for r in res_rows:
            by.setdefault(r.model_version_id, []).append(r)
        items.append({
            "id": e.id,
            "dataset_id": e.dataset_id,
            "dataset_name": ds_map.get(e.dataset_id, f"Dataset #{e.dataset_id}"),
            "dataset_version": e.dataset_version,
            "model_a_version_id": e.model_a_version_id,
            "model_b_version_id": e.model_b_version_id,
            "status": e.status,
            "config": e.config,
            "summary": {str(k): _agg(v) for k, v in by.items()},
            "created_at": e.created_at.isoformat(),
        })
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/regression")
def list_regression_reports(
    dataset_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    stmt = select(RegressionReport)
    if dataset_id:
        stmt = stmt.where(RegressionReport.dataset_id == dataset_id)
    rows = db.scalars(stmt.order_by(RegressionReport.created_at.desc()).limit(100)).all()
    return [
        {
            "id": r.id,
            "dataset_id": r.dataset_id,
            "baseline_version_id": r.baseline_version_id,
            "candidate_version_id": r.candidate_version_id,
            "metrics": r.metrics,
            "is_regression": r.is_regression,
            "created_by": r.created_by,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@router.get("/models/performance")
def model_performance_history(
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    models = {m.id: m for m in db.scalars(select(ModelRecord)).all()}
    versions = {v.id: v for v in db.scalars(select(ModelVersion)).all()}
    rows = db.scalars(select(ExperimentResult).order_by(ExperimentResult.id.asc())).all()
    grouped: dict[int, list[ExperimentResult]] = {}
    for r in rows:
        grouped.setdefault(r.model_version_id, []).append(r)
    out = []
    for vid, items in grouped.items():
        v = versions.get(vid)
        m = models.get(v.model_id) if v else None
        agg = _agg(items)
        out.append({
            "model_version_id": vid,
            "model_name": m.name if m else f"Model #{vid}",
            "provider": m.provider if m else "",
            "version": v.version if v else "",
            "is_baseline": v.is_baseline if v else False,
            **agg,
        })
    return out


@router.get("/annotations")
def list_all_annotations(
    status: str | None = None,
    label: str | None = None,
    sample_id: int | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    stmt = select(Annotation)
    if user.role == "candidate":
        stmt = stmt.where(Annotation.author_id == user.id)
    if status:
        stmt = stmt.where(Annotation.status == status)
    if label:
        stmt = stmt.where(Annotation.label == label)
    if sample_id:
        stmt = stmt.where(Annotation.sample_id == sample_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Annotation.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    users_map = {u.id: u.name for u in db.scalars(select(User)).all()}
    samples_map = {s.id: s for s in db.scalars(select(DatasetSample)).all()}
    return {
        "items": [
            {
                "id": a.id,
                "sample_id": a.sample_id,
                "sample_filename": samples_map[a.sample_id].filename if a.sample_id in samples_map else f"Sample #{a.sample_id}",
                "dataset_id": samples_map[a.sample_id].dataset_id if a.sample_id in samples_map else None,
                "author_id": a.author_id,
                "author_name": users_map.get(a.author_id, f"User #{a.author_id}"),
                "label": a.label,
                "start_s": a.start_s,
                "end_s": a.end_s,
                "comment": a.comment,
                "status": a.status,
                "reviewed_by": a.reviewed_by,
                "created_at": a.created_at.isoformat(),
            }
            for a in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
