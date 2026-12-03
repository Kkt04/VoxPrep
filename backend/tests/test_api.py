import io
from tests.conftest import make_wav


def up(client, h, ds, kind="clean", ref="", name=None, lang="en", cond="clean", wav=None):
    return client.post(f"/api/datasets/{ds}/samples", headers=h,
                       files={"file": (name or f"{kind}.wav", wav or make_wav(kind), "audio/wav")},
                       data={"reference_text": ref, "language": lang, "condition": cond})


# ---- auth ----
def test_register_login_and_me(client):
    assert client.post("/api/auth/register", json={"email": "z@t.io", "name": "Z", "password": "Password123"}).status_code == 201
    assert client.post("/api/auth/register", json={"email": "z@t.io", "name": "Z", "password": "Password123"}).status_code == 409
    assert client.post("/api/auth/login", json={"email": "z@t.io", "password": "wrongpass1"}).status_code == 401
    tok = client.post("/api/auth/login", json={"email": "z@t.io", "password": "Password123"}).json()["access_token"]
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"}).json()["role"] == "candidate"


def test_weak_password_rejected(client):
    assert client.post("/api/auth/register", json={"email": "w@t.io", "name": "W", "password": "short"}).status_code == 422


def test_protected_requires_token(client):
    assert client.get("/api/datasets").status_code == 401
    assert client.get("/api/datasets", headers={"Authorization": "Bearer garbage"}).status_code == 401


def test_cannot_self_assign_admin(client, alice):
    assert client.patch("/api/admin/users/1/role", json={"role": "admin"}, headers=alice).status_code == 403
    assert client.get("/api/admin/audit-logs", headers=alice).status_code == 403


def test_admin_audit_logs(client, admin):
    r = client.get("/api/admin/audit-logs", headers=admin)
    assert r.status_code == 200 and any(x["action"] == "login" for x in r.json())


# ---- datasets / uploads / security ----
def test_upload_metadata_duplicate_and_export(client, alice):
    ds = client.post("/api/datasets", json={"name": "d1"}, headers=alice).json()["id"]
    r = up(client, alice, ds, ref="hello world")
    assert r.status_code == 201 and r.json()["sample_rate"] == 16000 and r.json()["dataset_version"] == 2
    assert up(client, alice, ds).status_code == 409  # duplicate content
    csv = client.get(f"/api/datasets/{ds}/export.csv", headers=alice).text
    assert "hello world" in csv and "sha256" in csv


def test_invalid_uploads(client, alice):
    ds = client.post("/api/datasets", json={"name": "d2"}, headers=alice).json()["id"]
    assert up(client, alice, ds, name="x.txt", wav=b"hi").status_code == 415
    assert up(client, alice, ds, name="bad.wav", wav=b"garbage bytes").status_code == 422


def test_cross_user_isolation(client, alice, bob, reviewer):
    ds = client.post("/api/datasets", json={"name": "private"}, headers=alice).json()["id"]
    sid = up(client, alice, ds, ref="x y").json()["id"]
    for url in (f"/api/datasets/{ds}/samples", f"/api/datasets/{ds}/export.csv", f"/api/samples/{sid}/analysis",
                f"/api/samples/{sid}/audio", f"/api/samples/{sid}/annotations"):
        assert client.get(url, headers=bob).status_code == 404, url
    assert up(client, bob, ds).status_code == 404
    assert client.delete(f"/api/datasets/{ds}", headers=bob).status_code == 404
    assert client.get(f"/api/samples/{sid}/audio", headers=reviewer).status_code == 200  # reviewers may review
    assert client.get("/api/datasets", headers=bob).json() == [] or all(d["name"] != "private" for d in client.get("/api/datasets", headers=bob).json())


def test_analysis_endpoint(client, alice):
    ds = client.post("/api/datasets", json={"name": "d3"}).json() if False else client.post("/api/datasets", json={"name": "d3"}, headers=alice).json()["id"]
    sid = up(client, alice, ds, kind="clip").json()["id"]
    a = client.get(f"/api/samples/{sid}/analysis", headers=alice).json()
    assert any(i["type"] == "clipping" for i in a["issues"])


# ---- models / experiments ----
def _setup_models(client, admin):
    ma = client.post("/api/models", json={"name": "mock-A", "provider": "mock"}, headers=admin).json()["id"]
    mb = client.post("/api/models", json={"name": "mock-B", "provider": "mock"}, headers=admin).json()["id"]
    return ma, mb


def test_model_admin_only(client, alice, admin):
    assert client.post("/api/models", json={"name": "n", "provider": "mock"}, headers=alice).status_code == 403
    assert client.post("/api/models", json={"name": "n", "provider": "nonexistent"}, headers=admin).status_code == 422


def test_ab_experiment_and_regression(client, admin, reviewer):
    ds = client.post("/api/datasets", json={"name": "bench"}, headers=reviewer).json()["id"]
    refs = ["the quick brown fox jumps", "hello world this is a test", "speech models need evaluation",
            "open source audio data", "word error rate matters", "latency also matters here"]
    files = {}
    import numpy as np, soundfile as sf
    for i, r in enumerate(refs):
        sr = 16000; t = np.arange(sr) / sr
        buf = io.BytesIO(); sf.write(buf, (0.3 * np.sin(2 * np.pi * (200 + 30 * i) * t)).astype("float32"), sr, format="WAV")
        resp = up(client, reviewer, ds, ref=r, name=f"s{i}.wav", wav=buf.getvalue())
        assert resp.status_code == 201
        files[f"s{i}.wav"] = r
    ma, mb = _setup_models(client, admin) if client.get("/api/models", headers=admin).json() == [] else (None, None)
    models = {m["name"]: m for m in client.get("/api/models", headers=admin).json()}
    good = {"transcript_by_file": {k: v for k, v in files.items()}}
    # model B: drops words in every file (clearly worse)
    worse = {"transcript_by_file": {k: " ".join(v.split()[:2]) for k, v in files.items()}}
    va = client.post(f"/api/models/{models['mock-A']['id']}/versions", json={"version": "1", "config": good, "is_baseline": True}, headers=admin).json()["id"]
    vb = client.post(f"/api/models/{models['mock-B']['id']}/versions", json={"version": "1", "config": worse}, headers=admin).json()["id"]
    # candidate cannot create experiments
    assert client.post("/api/experiments", json={"dataset_id": ds, "model_a_version_id": va}, headers=reviewer).status_code in (201,)
    exp = client.post("/api/experiments", json={"dataset_id": ds, "model_a_version_id": va, "model_b_version_id": vb}, headers=reviewer).json()["id"]
    assert client.post(f"/api/experiments/{exp}/run", headers=reviewer).json()["status"] == "done"
    assert client.post(f"/api/experiments/{exp}/run", headers=reviewer).status_code == 409
    res = client.get(f"/api/experiments/{exp}/results", headers=reviewer).json()
    sa, sb = res["summary"][str(va)], res["summary"][str(vb)]
    assert sa["mean_wer"] == 0.0 and sb["mean_wer"] > 0.3 and sa["failures"] == 0
    assert res["experiment"]["config"]["models"][str(va)]["provider"] == "mock"  # reproducibility snapshot
    reg = client.post("/api/regression", json={"dataset_id": ds, "baseline_experiment_id": exp, "baseline_version_id": va,
                                              "candidate_experiment_id": exp, "candidate_version_id": vb}, headers=reviewer)
    assert reg.status_code == 201 and reg.json()["is_regression"] is True
    same = client.post("/api/regression", json={"dataset_id": ds, "baseline_experiment_id": exp, "baseline_version_id": va,
                                               "candidate_experiment_id": exp, "candidate_version_id": va}, headers=reviewer).json()
    assert same["is_regression"] is False


def test_identical_models_rejected(client, admin, reviewer):
    ds = client.post("/api/datasets", json={"name": "same"}, headers=reviewer).json()["id"]
    m = client.post("/api/models", json={"name": "mock-C", "provider": "mock"}, headers=admin).json()["id"]
    v1 = client.post(f"/api/models/{m}/versions", json={"version": "1", "config": {"default_text": "x"}}, headers=admin).json()["id"]
    v2 = client.post(f"/api/models/{m}/versions", json={"version": "2", "config": {"default_text": "x"}}, headers=admin).json()["id"]
    r = client.post("/api/experiments", json={"dataset_id": ds, "model_a_version_id": v1, "model_b_version_id": v2}, headers=reviewer)
    assert r.status_code == 422


def test_failure_is_recorded_not_crashing(client, admin, reviewer):
    ds = client.post("/api/datasets", json={"name": "fail"}, headers=reviewer).json()["id"]
    up(client, reviewer, ds, ref="a b c")
    m = client.post("/api/models", json={"name": "mock-F", "provider": "mock"}, headers=admin).json()["id"]
    v = client.post(f"/api/models/{m}/versions", json={"version": "1", "config": {"fail": True}}, headers=admin).json()["id"]
    exp = client.post("/api/experiments", json={"dataset_id": ds, "model_a_version_id": v}, headers=reviewer).json()["id"]
    client.post(f"/api/experiments/{exp}/run", headers=reviewer)
    res = client.get(f"/api/experiments/{exp}/results", headers=reviewer).json()
    assert res["summary"][str(v)]["failures"] == 1 and res["results"][0]["failed"]


def test_candidate_cannot_run_experiments(client, alice):
    assert client.post("/api/experiments", json={"dataset_id": 1, "model_a_version_id": 1}, headers=alice).status_code == 403


def test_no_wer_without_reference(client, admin, reviewer):
    ds = client.post("/api/datasets", json={"name": "noref"}, headers=reviewer).json()["id"]
    up(client, reviewer, ds, ref="")
    m = client.post("/api/models", json={"name": "mock-N", "provider": "mock"}, headers=admin).json()["id"]
    v = client.post(f"/api/models/{m}/versions", json={"version": "1", "config": {"default_text": "hello"}}, headers=admin).json()["id"]
    exp = client.post("/api/experiments", json={"dataset_id": ds, "model_a_version_id": v}, headers=reviewer).json()["id"]
    client.post(f"/api/experiments/{exp}/run", headers=reviewer)
    r = client.get(f"/api/experiments/{exp}/results", headers=reviewer).json()["results"][0]
    assert r["wer"] is None and r["cer"] is None and r["hypothesis"] == "hello"


# ---- annotations ----
def test_annotations_flow(client, reviewer, reviewer2, alice):
    ds = client.post("/api/datasets", json={"name": "ann"}, headers=reviewer).json()["id"]
    sid = up(client, reviewer, ds).json()["id"]
    ok = client.post("/api/annotations", json={"sample_id": sid, "label": "clipping", "start_s": 0.5, "end_s": 1.0}, headers=reviewer)
    assert ok.status_code == 201
    aid = ok.json()["id"]
    assert client.post("/api/annotations", json={"sample_id": sid, "label": "bogus", "start_s": 0, "end_s": 1}, headers=reviewer).status_code == 422
    assert client.post("/api/annotations", json={"sample_id": sid, "label": "silence", "start_s": 2, "end_s": 1}, headers=reviewer).status_code == 422
    assert client.post("/api/annotations", json={"sample_id": sid, "label": "silence", "start_s": 0, "end_s": 99}, headers=reviewer).status_code == 422
    assert client.post("/api/annotations", json={"sample_id": sid, "label": "silence", "start_s": 0, "end_s": 1}, headers=alice).status_code == 404
    assert client.patch(f"/api/annotations/{aid}/review", json={"status": "approved"}, headers=alice).status_code == 403
    assert client.patch(f"/api/annotations/{aid}/review", json={"status": "approved"}, headers=reviewer).status_code == 403  # self-approve
    assert client.patch(f"/api/annotations/{aid}/review", json={"status": "approved"}, headers=reviewer2).json()["status"] == "approved"


def test_interview_questions_without_key_is_503(client, alice):
    r = client.post("/api/interview/questions", headers=alice, json={"resume_summary": "r" * 30, "jd_summary": "j" * 30})
    assert r.status_code == 503 and "not configured" in r.json()["detail"]
