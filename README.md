# VoxPrep AI — Phase 1: Speech/ML Evaluation Core (backend)

Honest scope: this repository contains the **tested backend core** of VoxPrep AI (FastAPI + SQLAlchemy). The Next.js frontend and
the interview engine beyond question generation are **not built yet** — see `docs/CHECKLIST.md`.

## What works
Auth + roles, dataset manager, audio quality analysis, WER/CER, A/B ASR experiments, regression detection with bootstrap CIs,
annotations + review + Cohen's kappa, Groq question generation (structured/validated), audit logs.

## Environment & secrets (`.env`)
All secrets and runtime settings live in `.env` at the project root (ignored by git via `.gitignore`).
The backend automatically loads `.env` on startup (via `python-dotenv`, without overriding existing environment variables).

If `.env` does not exist yet:
```bash
cp .env.example .env
# Set SECRET_KEY to a long random string, e.g.:
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```

Key variables in `.env`:
- `SECRET_KEY` (required): signing key for JWT auth tokens.
- `DATABASE_URL`: defaults to `sqlite:///./voxprep.db` for local runs (switch to `postgresql+psycopg2://...` for local Postgres; Docker Compose overrides this automatically).
- `GROQ_API_KEY`, `GROQ_MODEL`: optional Groq credentials and model name for `/api/interview/questions`.
- `TOKEN_MINUTES`, `STORAGE_DIR`, `MAX_UPLOAD_MB`, `ALLOW_MOCK_ASR`: optional runtime settings.

## Quick start (local, SQLite, no Docker)
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload          # http://localhost:8000/docs
```
Create an admin (run from `backend/` so it uses the same `.env` and `./voxprep.db`):
```bash
python ../scripts/seed_admin.py you@example.com 'StrongPass123'
```

## Tests
```bash
cd backend && python -m pytest -q
```

## Real ASR (two independent engines)
```bash
pip install faster-whisper vosk
```
Register as admin (`POST /api/models`): provider `faster_whisper` (config `{"model_size":"base"}`) and provider `vosk`
(config `{"model_path":"/path/to/vosk-model"}`; download a model from the Vosk site). Create versions, then
`POST /api/experiments` and `/run`. WER/CER are only computed for samples that have a human-verified `reference_text`.
`mock` provider needs `ALLOW_MOCK_ASR=1` in `.env` and is for tests only.

## Groq
Set `GROQ_API_KEY` and `GROQ_MODEL` in `.env` (choose a currently supported model from console.groq.com docs). Without them the API returns 503 with a clear message.

## Docker (not verified in build sandbox)
```bash
# Ensure .env exists with a strong SECRET_KEY
docker compose up --build
```

## Key endpoints
`/api/auth/*`, `/api/datasets`, `/api/datasets/{id}/samples`, `/api/samples/{id}/analysis`, `/api/models`,
`/api/experiments`, `/api/experiments/{id}/run|results`, `/api/regression`, `/api/annotations`, `/api/interview/questions`. Interactive docs at `/docs`.

## Known limitations
Energy-based VAD and heuristic SNR (indicators, not ground truth); experiments run synchronously; no migrations yet.
# VoxPrep
