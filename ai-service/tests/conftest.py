import os

# Hermetic test env: never read the developer's real .env (it may hold a real Groq key).
os.environ["AI_SERVICE_SKIP_DOTENV"] = "1"
os.environ["AI_SERVICE_TOKEN"] = "test-service-token"
os.environ["GROQ_API_KEY"] = ""
os.environ["GROQ_MODEL"] = ""
os.environ["ALLOW_MOCK_ASR"] = "1"
os.environ.setdefault("MAX_UPLOAD_MB", "25")

import io

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from app.main import app

TOKEN = "test-service-token"
AUTH = {"X-Service-Token": TOKEN}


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


@pytest.fixture()
def client():
    return TestClient(app)


@pytest.fixture()
def auth():
    return dict(AUTH)
