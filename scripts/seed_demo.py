"""Idempotent seed script for local development demo accounts.

Usage (from backend/ with .venv active):
  python ../scripts/seed_demo.py

Requires APP_ENV=development (or local/test), ENABLE_DEMO_AUTH=1, and DEMO_USER_PASSWORD set in .env or env.
Refuses to run in production.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from app.core.config import get_settings, is_demo_auth_enabled
from app.core.db import Base, SessionLocal, engine
from app.models import entities  # noqa: F401
from app.services.workspace.seed import seed_demo_users

settings = get_settings()
if not is_demo_auth_enabled(settings):
    print(
        "Refusing to seed demo users: set APP_ENV=development, ENABLE_DEMO_AUTH=1, and a non-empty DEMO_USER_PASSWORD."
    )
    sys.exit(1)

Base.metadata.create_all(engine)
with SessionLocal() as db:
    seeded = seed_demo_users(db)
print("Demo accounts ready:", ", ".join(seeded))
