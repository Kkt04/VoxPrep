"""Create (or promote) an admin: SECRET_KEY=... python scripts/seed_admin.py admin@example.com 'StrongPass123'"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))
from app.main import app  # noqa: creates tables
from app.core.db import SessionLocal
from app.core.security import hash_password
from app.models.entities import User

email, pw = sys.argv[1].lower(), sys.argv[2]
with SessionLocal() as db:
    u = db.query(User).filter_by(email=email).first()
    if u: u.role = "admin"
    else: db.add(User(email=email, name="Admin", password_hash=hash_password(pw), role="admin"))
    db.commit()
print("admin ready:", email)
