# VoxPrep AI

AI mock-interview, speech-intelligence and model-evaluation platform.

VoxPrep AI does three things:

1. **Interview intelligence.** It runs adaptive mock interviews across eight modes and grades every answer against a rubric. Each grade cites quotes from the candidate's transcript and lists which expected concepts were or were not found.
2. **Speech intelligence.** It measures delivery (pace, pauses, fillers, audio quality) separately from answer content, and computes WER/CER only against human-verified reference transcripts.
3. **ML evaluation lab.** It benchmarks two distinct ASR engines (faster-whisper and Vosk), runs blind human A/B reviews and regression tests, and checks the AI interviewer itself.

Verified feature status: [`docs/CHECKLIST.md`](docs/CHECKLIST.md). Architecture: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). API: [`docs/API.md`](docs/API.md). Database: [`docs/DATABASE.md`](docs/DATABASE.md).

---

## Main features

| Area | What it does |
|---|---|
| Readiness assessment | Wizard with saved progress and a review step. Self-ratings are stored separately from the objectively scored diagnostic, and "calibration gaps" (high confidence, missed question) are flagged. |
| Preparation planner | 3–14 day plan built from the readiness profile, resume, JD gaps and weak interview topics. Tasks can be completed, skipped, flagged "needs practice", rescheduled or annotated. The page prompts regeneration when new evaluated answers exist. |
| Interview builder | Combine modes (technical, project deep dive, DSA, HR, system design, resume-based, stress, rapid fire) with per-mode question counts and minutes, plus persona, language, JD, resume and specific resume claims. Everything is persisted and used by the question engine. |
| Evidence-based evaluation | 8 rubric dimensions (0–10), correct/missing/incorrect concepts, transcript evidence, explanation gap, suggested answer and follow-up. Groq output is validated with Pydantic and malformed responses are rejected. "Missing" concepts are re-checked against the actual answer. Prompt version, model id and timestamp are stored, and human reviews are shown separately from AI scores. |
| Replay studio | Waveform playback with speed control, a clickable transcript (seek to sentence), filler, long-pause and audio-issue markers, timestamped notes, bookmarks, "mark for revision", and other attempts at the same question. |
| Progress & comparison | Trends (technical vs delivery, topics, WPM/fillers, activity), weakness recurrence, interview-vs-interview comparison by rubric dimension (warns when rubric versions differ), and first-vs-latest attempts per question. |
| Resume claims | Parsed projects, experience, education and achievements; extracted claims can be edited, tracked as "explained", and selected for a project deep dive. |
| Speech & audio QA | Dataset manager (SHA-256 duplicate and corrupt-file detection, CSV export, versioning), VAD timeline, RMS/peak/SNR/ZCR/spectral metrics, annotations with reviewer approval and Cohen's kappa. |
| ML evaluation lab | Model registry, A/B ASR experiments on frozen dataset versions, WER/CER/latency/failure rates, paired-bootstrap regression testing (no verdict under 5 paired samples), blind A/B human review with a server-side hidden mapping, interviewer QA with prompt-version comparison. |
| Admin | Analytics, user and role management, QA assignments, audit logs, settings. |

## Architecture (short)

```
Next.js 15 (App Router, React 19, TS, Tailwind, Recharts)
        │  typed API client (timeouts, 401 handling)
        ▼
FastAPI ── routers: auth/core · workspace · interviews · ml_lab · admin
   │        services: interview engine · evaluator · groq · audio analysis · speech adapters · metrics · assessment/plan
   ├── SQLAlchemy 2 + Alembic ── PostgreSQL (SQLite for local dev/tests)
   ├── Groq (LLM only: questions, evaluation, JD analysis, reports)
   └── ASR adapters: faster-whisper · Vosk · mock (tests only)
```

## Tech stack

Next.js 15, React 19, TypeScript, Tailwind CSS, Recharts, lucide-react · FastAPI, Pydantic v2, SQLAlchemy 2, Alembic, PostgreSQL 16 · Groq API · faster-whisper, Vosk · librosa, NumPy, SoundFile, JiWER · pytest, Vitest.

## Prerequisites

- Python 3.11+ (tested with 3.12) and Node.js 20+
- Optional: Docker (for Postgres via Compose), a Groq API key, faster-whisper or Vosk models

## Installation & running

### 1. Environment

```bash
cp .env.example .env                      # backend secrets/config (git-ignored)
python3 -c "import secrets; print(secrets.token_urlsafe(48))"   # paste into SECRET_KEY
cp frontend/.env.example frontend/.env.local                    # NEXT_PUBLIC_API_URL
```

### 2. Backend (http://localhost:8000, Swagger at /docs)

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head                      # create / migrate the database
python -m uvicorn app.main:app --reload
```

Create an admin: `python ../scripts/seed_admin.py admin@example.com 'StrongPass123'` (run from `backend/`).

### 3. Frontend (http://localhost:3000)

```bash
cd frontend
npm install
npm run dev
```

### Docker Compose (PostgreSQL + backend + frontend)

```bash
docker compose up --build                 # runs `alembic upgrade head` before starting the API
```

## Database setup & migrations

- Local default: `DATABASE_URL=sqlite:///./voxprep.db`
- PostgreSQL: `DATABASE_URL=postgresql+psycopg2://voxprep:voxprep@localhost:5432/voxprep`

```bash
cd backend
alembic upgrade head                          # apply migrations
alembic revision --autogenerate -m "message"  # after changing app/models/entities.py
alembic downgrade -1                          # roll back one revision
```

## Environment configuration

| Variable | Purpose |
|---|---|
| `SECRET_KEY` | JWT signing key (required, long random string) |
| `DATABASE_URL` | SQLAlchemy URL |
| `TOKEN_MINUTES` | Access-token lifetime (default 60; "remember me" = 7 days) |
| `STORAGE_DIR`, `MAX_UPLOAD_MB` | Upload storage path and size cap |
| `GROQ_API_KEY`, `GROQ_MODEL` | **Both** are required to enable Groq. Without them the app uses a transparent deterministic fallback, labelled in the UI |
| `ALLOW_MOCK_ASR` | `1` only for tests/demo; the mock provider is not a real model |
| `RATE_LIMIT_ENABLED`, `AUTH_MAX_FAILED_LOGINS`, `AUTH_MAX_REGISTRATIONS_PER_HOUR` | In-process auth rate limiting |
| `APP_ENV`, `ENABLE_DEMO_AUTH`, `DEMO_USER_PASSWORD` | Dev-only demo accounts (disabled in production) |
| `HF_HOME` | Optional cache location for downloaded Whisper models |

## External API & model requirements

- **Groq** (optional): set `GROQ_API_KEY` and `GROQ_MODEL` to a model listed at console.groq.com. Groq is used only for LLM work and is never presented as a speech engine.
- **faster-whisper** (optional): `pip install faster-whisper`, then register a model in the ML Lab with provider `faster_whisper` and config `{"model_size": "tiny.en"}` (or `base`, `small`…). The model downloads on first use.
- **Vosk** (optional, a genuinely different Kaldi-based engine): `pip install vosk`, download a model (e.g. `vosk-model-small-en-us-0.15` from alphacephei.com/vosk/models), and register provider `vosk` with config `{"model_path": "/abs/path/to/model"}`.
- Interview answers using ASR pick up the registered, enabled model version for that provider (baseline first).

## Demo accounts (development only)

With `APP_ENV=development`, `ENABLE_DEMO_AUTH=1` and `DEMO_USER_PASSWORD` set, startup seeds `candidate@voxprep.local`, `reviewer@voxprep.local` and `admin@voxprep.local` (password = `DEMO_USER_PASSWORD`). The login page shows a "Local Demo Accounts" panel in `npm run dev` only. Seeding and the endpoint are disabled when `APP_ENV=production`.

## Running tests

```bash
cd backend && .venv/bin/python -m pytest -q          # 48 tests: API, security, audio, metrics, Groq (mocked HTTP)
cd frontend && npx tsc --noEmit && npm test && npm run build
```

Tests use SQLite, mocked Groq HTTP transport and the labelled `mock` ASR provider. Real-engine runs (faster-whisper and Vosk on spoken clips) were run manually; results are in `docs/CHECKLIST.md`.

## Known limitations

- ASR runs synchronously inside the request (no job queue yet). Long recordings block the request.
- Word timestamps in the replay are **approximate** (spread across VAD speech segments) because the adapters return plain text. The UI says so.
- Language detection and code-switching analysis are not implemented. Interruption/overlap detection does not apply to single-speaker recordings.
- Without Groq, evaluation is a deterministic keyword/rubric heuristic. Its "consistency" is trivially 100%, so the QA suite is only meaningful with a live LLM.
- TTS model comparison, coding workspace with sandboxed execution, company packs, account self-deletion and retention enforcement are not implemented. STAR evaluation is partial: HR answers are checked for Situation/Task/Action/Result concepts, with no dedicated STAR scorecard (see checklist).
- Rate limiting is per-process memory; use Redis for multi-instance deployments.
- Live Groq integration is unit-tested with mocked HTTP only.

## Future improvements

Background job queue (RQ/Celery) for ASR and analysis; ASR word-level timestamps (faster-whisper `word_timestamps=True`); TTS comparison; sandboxed code-execution service; company preparation packs; GDPR-style export/delete; Redis-backed rate limiting; Playwright UI tests.
