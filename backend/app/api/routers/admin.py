from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import audit, require_roles
from app.core.db import get_db
from app.models.entities import (
    Annotation,
    AppSetting,
    AuditLog,
    Dataset,
    DatasetSample,
    Experiment,
    InterviewSession,
    ModelRecord,
    QAAssignment,
    RegressionReport,
    User,
)

router = APIRouter(prefix="/api", tags=["admin_qa"])


@router.get("/admin/analytics")
def platform_analytics(
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    users = db.scalars(select(User)).all()
    role_counts = {"candidate": 0, "reviewer": 0, "admin": 0}
    for u in users:
        role_counts[u.role] = role_counts.get(u.role, 0) + 1

    total_interviews = db.scalar(select(func.count(InterviewSession.id))) or 0
    completed_interviews = db.scalar(select(func.count(InterviewSession.id)).where(InterviewSession.status == "completed")) or 0
    avg_interview_score = db.scalar(
        select(func.avg(InterviewSession.overall_score)).where(InterviewSession.overall_score.is_not(None))
    )
    total_datasets = db.scalar(select(func.count(Dataset.id)).where(Dataset.deleted_at.is_(None))) or 0
    total_samples = db.scalar(select(func.count(DatasetSample.id))) or 0
    total_models = db.scalar(select(func.count(ModelRecord.id))) or 0
    total_experiments = db.scalar(select(func.count(Experiment.id))) or 0
    total_regressions = db.scalar(select(func.count(RegressionReport.id))) or 0
    flagged_regressions = db.scalar(select(func.count(RegressionReport.id)).where(RegressionReport.is_regression.is_(True))) or 0

    pending_annotations = db.scalar(select(func.count(Annotation.id)).where(Annotation.status == "pending")) or 0
    approved_annotations = db.scalar(select(func.count(Annotation.id)).where(Annotation.status == "approved")) or 0
    rejected_annotations = db.scalar(select(func.count(Annotation.id)).where(Annotation.status == "rejected")) or 0
    open_qa = db.scalar(select(func.count(QAAssignment.id)).where(QAAssignment.status != "completed")) or 0

    return {
        "users": {"total": len(users), "by_role": role_counts},
        "interviews": {
            "total": total_interviews,
            "completed": completed_interviews,
            "avg_score": round(float(avg_interview_score), 1) if avg_interview_score is not None else None,
        },
        "ml_lab": {
            "datasets": total_datasets,
            "samples": total_samples,
            "models": total_models,
            "experiments": total_experiments,
            "regressions": total_regressions,
            "flagged_regressions": flagged_regressions,
        },
        "qa": {
            "pending_annotations": pending_annotations,
            "approved_annotations": approved_annotations,
            "rejected_annotations": rejected_annotations,
            "open_assignments": open_qa,
        },
    }


@router.get("/admin/users")
def list_users(
    role: str | None = None,
    is_active: bool | None = None,
    q: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("reviewer", "admin")),
):
    stmt = select(User)
    if role:
        stmt = stmt.where(User.role == role)
    if is_active is not None:
        stmt = stmt.where(User.is_active.is_(is_active))
    if q:
        stmt = stmt.where(or_(User.email.ilike(f"%{q}%"), User.name.ilike(f"%{q}%")))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(User.id.asc()).offset((page - 1) * page_size).limit(page_size)).all()
    return {
        "items": [
            {
                "id": u.id,
                "email": u.email,
                "name": u.name,
                "role": u.role,
                "is_active": u.is_active,
                "created_at": u.created_at.isoformat(),
            }
            for u in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


class UserUpdateIn(BaseModel):
    role: str | None = None
    is_active: bool | None = None


@router.patch("/admin/users/{user_id}")
def update_user(
    user_id: int,
    body: UserUpdateIn,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("admin")),
):
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "User not found")
    if body.role is not None:
        if body.role not in ("candidate", "reviewer", "admin"):
            raise HTTPException(422, "Invalid role")
        u.role = body.role
    if body.is_active is not None:
        if u.id == admin.id and not body.is_active:
            raise HTTPException(422, "Admins cannot deactivate themselves")
        u.is_active = body.is_active
    db.commit()
    audit(db, admin.id, "user_updated", f"user:{u.id}", f"role={u.role},active={u.is_active}")
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "is_active": u.is_active}


# ---------- QA Assignments ----------
class QAAssignmentIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    dataset_id: int
    assignee_id: int
    priority: str = "medium"
    due_date: str | None = None
    notes: str = ""


class QAAssignmentUpdateIn(BaseModel):
    status: str | None = None
    priority: str | None = None
    notes: str | None = None


def _qa_dict(a: QAAssignment, users_map: dict[int, User], ds_map: dict[int, Dataset]) -> dict:
    assignee = users_map.get(a.assignee_id)
    ds = ds_map.get(a.dataset_id)
    return {
        "id": a.id,
        "title": a.title,
        "dataset_id": a.dataset_id,
        "dataset_name": ds.name if ds else f"Dataset #{a.dataset_id}",
        "assignee_id": a.assignee_id,
        "assignee_name": assignee.name if assignee else f"User #{a.assignee_id}",
        "assignee_email": assignee.email if assignee else "",
        "assigned_by": a.assigned_by,
        "status": a.status,
        "priority": a.priority,
        "due_date": a.due_date,
        "notes": a.notes,
        "created_at": a.created_at.isoformat(),
    }


@router.get("/qa/assignments")
def list_qa_assignments(
    status: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    stmt = select(QAAssignment)
    if user.role == "reviewer":
        stmt = stmt.where(QAAssignment.assignee_id == user.id)
    if status:
        stmt = stmt.where(QAAssignment.status == status)
    rows = db.scalars(stmt.order_by(QAAssignment.created_at.desc())).all()
    users_map = {u.id: u for u in db.scalars(select(User)).all()}
    ds_map = {d.id: d for d in db.scalars(select(Dataset)).all()}
    return [_qa_dict(r, users_map, ds_map) for r in rows]


@router.post("/qa/assignments", status_code=201)
def create_qa_assignment(
    body: QAAssignmentIn,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("admin")),
):
    if body.priority not in ("low", "medium", "high"):
        raise HTTPException(422, "priority must be low, medium, or high")
    ds = db.get(Dataset, body.dataset_id)
    if not ds or ds.deleted_at is not None:
        raise HTTPException(404, "Dataset not found")
    assignee = db.get(User, body.assignee_id)
    if not assignee or assignee.role not in ("reviewer", "admin"):
        raise HTTPException(422, "Assignee must be a reviewer or admin")
    qa = QAAssignment(
        title=body.title.strip(),
        dataset_id=ds.id,
        assignee_id=assignee.id,
        assigned_by=admin.id,
        priority=body.priority,
        due_date=body.due_date,
        notes=body.notes.strip(),
    )
    db.add(qa)
    db.commit()
    db.refresh(qa)
    audit(db, admin.id, "qa_assigned", f"qa:{qa.id}", f"assignee={assignee.email}")
    return _qa_dict(qa, {assignee.id: assignee}, {ds.id: ds})


@router.patch("/qa/assignments/{qa_id}")
def update_qa_assignment(
    qa_id: int,
    body: QAAssignmentUpdateIn,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    qa = db.get(QAAssignment, qa_id)
    if not qa:
        raise HTTPException(404, "QA assignment not found")
    if user.role == "reviewer" and qa.assignee_id != user.id:
        raise HTTPException(403, "Cannot modify another reviewer's assignment")
    if body.status is not None:
        if body.status not in ("open", "in_review", "completed"):
            raise HTTPException(422, "Invalid status")
        qa.status = body.status
    if body.priority is not None:
        if body.priority not in ("low", "medium", "high"):
            raise HTTPException(422, "Invalid priority")
        qa.priority = body.priority
    if body.notes is not None:
        qa.notes = body.notes.strip()
    db.commit()
    audit(db, user.id, "qa_updated", f"qa:{qa.id}", qa.status)
    return {"id": qa.id, "status": qa.status, "priority": qa.priority, "notes": qa.notes}


# ---------- Admin Settings ----------
class SettingsUpdateIn(BaseModel):
    settings: dict[str, dict | int | float | str | bool]


@router.get("/admin/settings")
def get_admin_settings(db: Session = Depends(get_db), admin: User = Depends(require_roles("admin"))):
    rows = db.scalars(select(AppSetting).order_by(AppSetting.key.asc())).all()
    return [
        {
            "key": r.key,
            "value": r.value.get("value") if isinstance(r.value, dict) and "value" in r.value else r.value,
            "description": r.description,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in rows
    ]


@router.get("/admin/interviews")
def list_interviews_for_review(
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("reviewer", "admin")),
):
    rows = db.scalars(select(InterviewSession).order_by(InterviewSession.started_at.desc()).limit(50)).all()
    users_map = {u.id: u for u in db.scalars(select(User)).all()}
    return [
        {
            "id": s.id,
            "title": s.title,
            "target_role": s.target_role,
            "candidate_id": s.user_id,
            "candidate_name": users_map[s.user_id].name if s.user_id in users_map else f"User #{s.user_id}",
            "status": s.status,
            "technical_score": s.technical_score,
            "communication_score": s.communication_score,
            "started_at": s.started_at.isoformat(),
        }
        for s in rows
    ]


@router.put("/admin/settings")
def update_admin_settings(
    body: SettingsUpdateIn,
    db: Session = Depends(get_db),
    admin: User = Depends(require_roles("admin")),
):
    for key, val in body.settings.items():
        row = db.scalar(select(AppSetting).where(AppSetting.key == key))
        wrapped = val if isinstance(val, dict) else {"value": val}
        if not row:
            row = AppSetting(key=key, value=wrapped, updated_by=admin.id)
            db.add(row)
        else:
            row.value = wrapped
            row.updated_by = admin.id
    db.commit()
    audit(db, admin.id, "settings_updated", "app_settings", ",".join(sorted(body.settings.keys())))
    return get_admin_settings(db=db, admin=admin)
