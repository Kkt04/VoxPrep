import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session
from app.core.db import get_db
from app.core.security import decode_token
from app.models.entities import AuditLog, Dataset, User

bearer = HTTPBearer(auto_error=False)


def current_user(cred: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)) -> User:
    if not cred:
        raise HTTPException(401, "Not authenticated")
    try:
        data = decode_token(cred.credentials)
    except jwt.PyJWTError:
        raise HTTPException(401, "Invalid or expired token")
    user = db.get(User, int(data["sub"]))
    if not user or not user.is_active:
        raise HTTPException(401, "User inactive or missing")
    return user


def require_roles(*roles):
    def dep(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(403, "Insufficient permissions")
        return user
    return dep


def get_dataset_for(db: Session, user: User, dataset_id: int) -> Dataset:
    """Ownership check: owner, reviewer or admin only. 404 (not 403) to avoid leaking existence."""
    ds = db.get(Dataset, dataset_id)
    if not ds or ds.deleted_at is not None or (ds.owner_id != user.id and user.role not in ("reviewer", "admin")):
        raise HTTPException(404, "Dataset not found")
    return ds


def audit(db: Session, user_id, action: str, resource: str = "", detail: str = ""):
    db.add(AuditLog(user_id=user_id, action=action, resource=resource, detail=detail))
    db.commit()
