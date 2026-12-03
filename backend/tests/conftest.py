import os, tempfile
_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["SECRET_KEY"] = "test-secret-key-not-for-production-use-1234567890"
os.environ["STORAGE_DIR"] = f"{_tmp}/storage"
os.environ["ALLOW_MOCK_ASR"] = "1"
os.environ["GROQ_API_KEY"] = ""
os.environ["GROQ_MODEL"] = ""
os.environ["APP_ENV"] = "test"
os.environ["ENABLE_DEMO_AUTH"] = "0"

import io
import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient
from app.main import app
from app.core.db import SessionLocal
from app.models.entities import User


def make_wav(kind="clean", sr=16000, dur=3.0) -> bytes:
    t = np.arange(int(sr * dur)) / sr
    rng = np.random.default_rng({"clean": 1, "clip": 2, "silent": 3, "noisy": 4, "dropout": 5}.get(kind, 9))
    y = 0.3 * np.sin(2 * np.pi * 220 * t) * (0.6 + 0.4 * np.sin(2 * np.pi * 3 * t))
    if kind == "clean":
        y = y + 0.0005 * rng.standard_normal(len(t))
    elif kind == "clip":
        y = np.clip(y * 6, -1, 1)
    elif kind == "silent":
        y = 1e-6 * rng.standard_normal(len(t))
    elif kind == "noisy":
        y = y + 0.25 * rng.standard_normal(len(t))
    elif kind == "dropout":
        y = y + 0.0005 * rng.standard_normal(len(t))
        y[int(1.0 * sr):int(1.2 * sr)] = 0.0
    buf = io.BytesIO()
    sf.write(buf, y.astype("float32"), sr, format="WAV", subtype="FLOAT" if kind == "dropout" else "PCM_16")
    return buf.getvalue()


@pytest.fixture(scope="session")
def client():
    return TestClient(app)


def _signup(client, email, role=None):
    client.post("/api/auth/register", json={"email": email, "name": email.split("@")[0], "password": "Password123"})
    if role:
        with SessionLocal() as db:
            u = db.query(User).filter_by(email=email).one()
            u.role = role
            db.commit()
    r = client.post("/api/auth/login", json={"email": email, "password": "Password123"})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture(scope="session")
def admin(client): return _signup(client, "admin@test.io", "admin")
@pytest.fixture(scope="session")
def reviewer(client): return _signup(client, "rev@test.io", "reviewer")
@pytest.fixture(scope="session")
def reviewer2(client): return _signup(client, "rev2@test.io", "reviewer")
@pytest.fixture(scope="session")
def alice(client): return _signup(client, "alice@test.io")
@pytest.fixture(scope="session")
def bob(client): return _signup(client, "bob@test.io")
