# VoxPrep AI — Full-Stack Interview Intelligence & Speech Evaluation Platform

Full-stack application with a **Next.js + React + TypeScript + Tailwind CSS** frontend (`frontend/`) and a **FastAPI + SQLAlchemy + Alembic** backend (`backend/`). See `docs/CHECKLIST.md` for verified feature status.

## Environment & secrets (`.env`, `frontend/.env.local`)
All backend secrets and runtime configuration live in `.env` at the project root (ignored by git via `.gitignore`).
The backend automatically loads `.env` on startup (via `python-dotenv`, without overriding existing environment variables).

If `.env` does not exist yet:
```bash
cp .env.example .env
# Set SECRET_KEY to a long random string:
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```

Frontend API base URL lives in `frontend/.env.local` (copied from `frontend/.env.example`):
```bash
cp frontend/.env.example frontend/.env.local
```

## Quick start (local, SQLite, no Docker)

### 1. Start the Backend (`http://localhost:8000`)
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
python -m uvicorn app.main:app --reload
```
Optional — create an admin user (run from `backend/`):
```bash
python ../scripts/seed_admin.py admin@example.com 'StrongPass123'
```

### Local Development Demo Accounts (Dev-Only)
When `APP_ENV=development`, `ENABLE_DEMO_AUTH=1`, and `DEMO_USER_PASSWORD` are set in `.env`, backend startup (and `python ../scripts/seed_demo.py`) idempotently seeds three local demo accounts with hashed passwords:

| Role | Email | Default Dev Password | Landing Route |
| --- | --- | --- | --- |
| Candidate | `candidate@voxprep.local` | `DEMO_USER_PASSWORD` in `.env` (`VoxPrepDev!2026` locally) | `/dashboard` |
| Reviewer | `reviewer@voxprep.local` | `DEMO_USER_PASSWORD` in `.env` (`VoxPrepDev!2026` locally) | `/admin` |
| Admin | `admin@voxprep.local` | `DEMO_USER_PASSWORD` in `.env` (`VoxPrepDev!2026` locally) | `/admin` |

On the `/login` page in `npm run dev` (`NODE_ENV=development`), a collapsible **Local Demo Accounts** panel lets you pre-fill credentials without auto-submitting. In production (`APP_ENV=production` / `next build`), demo seeding and `/api/auth/demo-accounts` are disabled (`404`) and the UI panel is excluded from the production bundle.

### 2. Start the Frontend (`http://localhost:3000`)
In a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000` in your browser (Swagger API docs are at `http://localhost:8000/docs`).

## Tests & Verification
```bash
# Backend tests (Pytest)
cd backend && .venv/bin/python -m pytest -q

# Frontend typecheck, unit tests & production build
cd frontend && npx tsc --noEmit && npm test && npm run build
```

## Real ASR (optional)
```bash
pip install faster-whisper vosk
```
Register models as admin (`POST /api/models` or via **ML Evaluation Lab** in the UI): `faster_whisper` (`{"model_size":"base"}`) or `vosk` (`{"model_path":"/path/to/vosk-model"}`). `mock` provider requires `ALLOW_MOCK_ASR=1` and is for tests/demo only.

## Groq LLM (optional)
Set `GROQ_API_KEY` and `GROQ_MODEL` in `.env` (pick a supported model from console.groq.com). Without them, `/api/interview/questions` returns `503`, while interview evaluation and JD analysis fall back transparently to deterministic heuristic/question-bank mode.

## Docker Compose (PostgreSQL + Backend + Frontend)
```bash
# Ensure .env exists with a strong SECRET_KEY
docker compose up --build
```
