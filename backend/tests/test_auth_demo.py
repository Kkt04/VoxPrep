from app.core.db import SessionLocal
from app.core.security import decode_token
from app.models.entities import User
from app.services.workspace.seed import seed_demo_users
from sqlalchemy import func, select


def test_demo_auth_disabled_in_production(client, monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("ENABLE_DEMO_AUTH", "1")
    monkeypatch.setenv("DEMO_USER_PASSWORD", "ProdBlocked123")
    assert client.get("/api/auth/demo-accounts").status_code == 404
    with SessionLocal() as db:
        assert seed_demo_users(db) == []


def test_demo_auth_disabled_when_flag_off(client, monkeypatch):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ENABLE_DEMO_AUTH", "0")
    monkeypatch.setenv("DEMO_USER_PASSWORD", "DevPass123")
    assert client.get("/api/auth/demo-accounts").status_code == 404


def test_demo_seed_idempotent_and_real_login(client, monkeypatch):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("ENABLE_DEMO_AUTH", "1")
    monkeypatch.setenv("DEMO_USER_PASSWORD", "VoxPrepDev!2026")

    with SessionLocal() as db:
        first = seed_demo_users(db)
        second = seed_demo_users(db)
        assert len(first) == 3 and first == second
        for email in first:
            count = db.scalar(select(func.count(User.id)).where(User.email == email))
            assert count == 1

    r = client.get("/api/auth/demo-accounts")
    assert r.status_code == 200
    accounts = r.json()["accounts"]
    assert {a["email"]: a["role"] for a in accounts} == {
        "candidate@voxprep.local": "candidate",
        "reviewer@voxprep.local": "reviewer",
        "admin@voxprep.local": "admin",
    }

    # Authenticate each demo user through the real /api/auth/login endpoint
    for acct in accounts:
        login_res = client.post(
            "/api/auth/login",
            json={"email": acct["email"], "password": acct["password"], "remember_me": True},
        )
        assert login_res.status_code == 200
        body = login_res.json()
        assert body["role"] == acct["role"]
        me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
        assert me.status_code == 200 and me.json()["role"] == acct["role"]

    # Verify remember_me extends token expiry compared to default
    short_tok = client.post(
        "/api/auth/login",
        json={"email": "candidate@voxprep.local", "password": "VoxPrepDev!2026", "remember_me": False},
    ).json()["access_token"]
    long_tok = client.post(
        "/api/auth/login",
        json={"email": "candidate@voxprep.local", "password": "VoxPrepDev!2026", "remember_me": True},
    ).json()["access_token"]
    assert decode_token(long_tok)["exp"] > decode_token(short_tok)["exp"] + 3600
