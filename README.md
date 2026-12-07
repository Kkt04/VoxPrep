# VoxPrep AI

**AI mock interviews, real-time AI video interviews, and evidence-backed feedback in one platform.**

VoxPrep AI lets candidates practice technical, behavioral, resume-grounded, and system-design interviews out loud and receive evidence-backed feedback. Spoken answers are transcribed, scored by an LLM judge against a weighted rubric with verbatim transcript quotes, and scored separately from speech delivery (pace, pauses, filler words, audio quality).

> **Guiding rule: honest numbers, or no numbers.** Feedback quotes are verified against the candidate's transcript, self-assessed confidence is kept separate from measured skill, and an answer that could not be evaluated is saved as *failed* (with a retry action), never given a default score.

---

## Contents

1. [A. Project Overview](#a-project-overview)
2. [B. Architecture](#b-architecture)
3. [C. Prerequisites](#c-prerequisites)
4. [D. Environment Setup](#d-environment-setup)
5. [E. Installation Commands](#e-installation-commands)
6. [F. Database Commands (Drizzle + PostgreSQL)](#f-database-commands-drizzle--postgresql)
7. [G. Running the Application](#g-running-the-application)
8. [H. Logs and Debugging](#h-logs-and-debugging)
9. [I. Database Inspection](#i-database-inspection)
10. [J. Testing](#j-testing)
11. [K. Troubleshooting](#k-troubleshooting)
12. [L. Production Deployment (Vercel)](#l-production-deployment-vercel)

---

## A. Project Overview

### Main Features

- **Readiness Assessment**: 5-minute multi-step wizard capturing role, experience, self-rated confidence, and an objective technical diagnostic (flags calibration gaps).
- **Resume Parsing**: Upload PDF/DOCX/TXT/MD resumes; skills, projects, experience, and verifiable claims are extracted, and profile suggestions are shown in a review-before-apply dialog. Contact details are detected locally and redacted before any LLM call.
- **Job Descriptions**: Upload (PDF/DOCX/TXT) or paste a JD, get structured extraction you can edit, replace, or remove, and see deterministic skill matching against your resume (no resume text is sent to the LLM provider). Pick a JD in mock or video interview setup and the interviewer probes the gaps.
- **AI Video Interview ("Ava")**: Turn-by-turn spoken interview with device checks, VAD turn-end detection, adaptive follow-ups, pause/resume/recovery, optional consented answer-audio retention, and end-of-interview report.
- **Interviewer Voice Settings**: Choose accent (Indian / American / British English), device voice, and speed, with a preview; saved per browser and used for every utterance.
- **Custom Mock Interviews**: Combine up to 8 modes (`technical`, `project_deep_dive`, `dsa`, `system_design`, `hr`, `resume_based`, `stress`, `rapid_fire`) with voice or typed answers. The interview list shows each answer's status: Evaluated, Pending, Evaluating, Failed, or Needs answer.
- **LLM-as-a-Judge Scoring**: Weighted rubric (technical: 35/20/20/15/10, plus a behavioral variant), final scores computed in code rather than by the model, verdict caps, strict JSON schema validated with Zod on the server, and a provider abstraction (Groq, Gemini, OpenRouter, OpenAI, or any OpenAI-compatible endpoint) with optional fallback. Empty answers are rejected; session scores count evaluated turns only (follow-ups weigh 0.5).
- **Replay Studio**: WaveSurfer.js waveform playback, click-to-seek transcript (Groq Whisper segment timestamps), filler/pause markers, timestamped notes, and bookmarks.
- **Practice Question Bank & Preparation Plans**: Admin-curated questions with conceptual grading (expected concepts revealed only after first attempt) and 3–14 day adaptive study plans.

### User Roles

| Role | Capabilities |
|---|---|
| **Candidate** | Readiness assessment, resume/JD uploads, mock & AI video interviews, practice question bank, preparation plan, personal progress trends. Cannot see reviewer notes, other candidates, or admin/staff routes. |
| **Reviewer** | Scoped strictly to **admin-assigned candidates** (`reviewer_assignments`). Views candidate profiles, inline CV previews (no raw CV download), interviews, performance analytics, internal notes/ratings, review status, read-only question bank, and **assigned-candidate Activity Logs**. |
| **Admin** | Full platform access across all candidates, question bank CRUD/archiving, user role/activation management (with server-side JWT revocation), reviewer assignments, application settings, AI service diagnostics, and full **Activity / Audit Logs**. |

### Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend** | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Recharts, WaveSurfer.js, Lucide |
| **Main Backend** | Node.js 22+, TypeScript, Express 5, Zod 4, Multer, JWT (`jsonwebtoken`), **Pino** structured logging, **Vercel Blob** (`@vercel/blob`) |
| **Database & ORM** | PostgreSQL 17, **Drizzle ORM**, **Drizzle Kit** (`drizzle-kit`), `pg` connection pool |
| **AI & Speech Service** | Python 3.12, FastAPI, Uvicorn, Pydantic, librosa, NumPy, SoundFile, JiWER, pypdf, OpenAI-compatible LLM providers (Groq, Gemini, OpenRouter, OpenAI), optional Groq Whisper/TTS, optional faster-whisper / Vosk / WebRTC VAD |
| **Testing** | Vitest + Supertest (real PostgreSQL via `embedded-postgres`), pytest |

---

## B. Architecture

```mermaid
flowchart LR
  Browser["Next.js 15 Frontend<br/>(frontend/)"] -- "REST + Bearer JWT (/api/*)" --> API["Express + TypeScript API<br/>(server/)"]
  API -- "Drizzle ORM (SQL)" --> PG[("PostgreSQL 17")]
  API -- "Private Object Storage" --> Blob["Vercel Blob / Local STORAGE_DIR"]
  API -- "HTTP + X-Service-Token + X-Request-Id" --> AI["FastAPI AI Service<br/>(ai-service/, stateless)"]
  AI -- "LLM judge + interviewer" --> LLM["LLM provider<br/>(Groq / Gemini / OpenRouter / OpenAI)"]
  AI -- "Optional" --> Groq["Groq Whisper / TTS"]
```

- **Drizzle ORM is the single source of truth**: All 34 tables, foreign keys, indexes, CHECK constraints, and relations live in [`server/src/db/schema/`](server/src/db/schema). No SQLAlchemy models or Alembic migrations are used by the application.
- **Stateless Python AI Service (`ai-service/`)**: Holds **no database** and **no user records**. `server/` sends only the data required for a computation (audio bytes, transcript, active prompt text, candidate context) authenticated via `X-Service-Token`.
- **Service-to-service tracing**: `server/` generates or forwards `X-Request-Id` on every request and propagates it to `ai-service/`, allowing end-to-end log correlation.
- **Legacy SQLite preservation**: `backend/voxprep.db` (and `backend/storage/`) remain untouched on disk solely as an offline source for `npm --prefix server run db:import-sqlite`. Obsolete SQLAlchemy/Alembic source code has been removed.

### Repository Layout

```
voxprep-ai/
├── package.json               Root workspace scripts (dev, db:*, logs:*, test, build)
├── vercel.json                Vercel Services configuration (frontend + server + ai)
├── docker-compose.yml         Local multi-container stack (db, ai, server, frontend)
├── .env.example               Root environment template (server + ai-service + docker)
├── frontend/                  Next.js 15 App Router web application
│   ├── .env.example           Frontend public env template (NEXT_PUBLIC_API_URL)
│   └── src/
│       ├── app/               Pages (dashboard, workspace/*, interviews/*, admin/*)
│       ├── components/        UI primitives, layout, providers, audio & video widgets
│       └── lib/api/           Typed REST client (apiRequest, authApi, workspaceApi, staffApi, adminApi)
├── server/                    TypeScript Express API + Drizzle ORM
│   ├── drizzle/               Reviewed SQL migrations (0000..0005) + meta/_journal.json
│   ├── drizzle.config.ts      Drizzle Kit configuration
│   ├── scripts/               local-postgres.ts, db-inspect.ts, db-reset.ts, import-sqlite.ts
│   ├── src/
│   │   ├── db/schema/         34 Drizzle tables + relations
│   │   ├── lib/               logger.ts (Pino), audit.ts, auth.ts, storage.ts, security.ts, rateLimit.ts
│   │   ├── routes/            auth, workspace, questions, interviews, liveInterviews, staff, admin, mlLab (API only: prompt registry; no UI)
│   │   └── services/          aiClient, answerEvaluation, assessment, dashboard, interviewService, liveInterview, performance, prompts
│   └── tests/                 PostgreSQL integration test suites (Vitest + Supertest)
├── ai-service/                Stateless Python FastAPI AI/speech service
│   ├── app/
│   │   ├── main.py            FastAPI entrypoint + request logging middleware
│   │   ├── logging_config.py  Structured JSON logger with secret redaction
│   │   ├── api/               /v1 endpoints: audio, asr, metrics, text, llm, qa, interviewer, tts
│   │   └── services/          Audio analysis, VAD, ASR adapters, LLM judge (evaluation/judge.py), LLM providers, resume/JD documents
│   └── tests/                 pytest unit & API contract tests
├── scripts/                   dev-all.mjs, dev-stack.sh
└── docs/                      DATABASE.md, AI_SERVICE_CONTRACT.md, MIGRATION_DRIZZLE.md
```

---

## C. Prerequisites

- **Node.js**: `22.x` LTS or newer (verified with `v22.22.2`)
- **npm**: `10.x` or newer (verified with `10.9.7`)
- **Python**: `3.11` or `3.12` (verified with `3.12.0`)
- **PostgreSQL**: Optional to install separately — `npm run dev:db` starts an embedded PostgreSQL 17 instance locally on port `5433`. Local Homebrew/system PostgreSQL or Docker also work.
- **Docker & Docker Compose**: Optional, for containerized local runs (`docker compose up --build`).

---

## D. Environment Setup

Create local `.env` files from the templates (never commit real secrets):

```bash
cp .env.example .env
cp frontend/.env.example frontend/.env.local
```

Generate secure random values for `SECRET_KEY` and `AI_SERVICE_TOKEN` and paste them into `.env`:

```bash
python3 -c "import secrets; print('SECRET_KEY=' + secrets.token_urlsafe(48))"
python3 -c "import secrets; print('AI_SERVICE_TOKEN=' + secrets.token_urlsafe(32))"
```

### Environment Variables Reference

| Variable | Service(s) | Required | Description |
|---|---|---|---|
| `DATABASE_URL` | `server/` | Yes | PostgreSQL connection URL (local default: `postgresql://voxprep:voxprep@127.0.0.1:5433/voxprep`) |
| `SECRET_KEY` | `server/` | Yes | JWT HS256 signing secret (generate ≥48 URL-safe bytes) |
| `TOKEN_MINUTES` | `server/` | No | Default JWT expiration in minutes (default `60`) |
| `PORT` | `server/` | No | Express API port (default `4000`) |
| `PG_POOL_MAX` | `server/` | No | Max `pg.Pool` connections (default `10`) |
| `TRUST_PROXY` | `server/` | No | Set `1` behind reverse proxies / Vercel (auto-enabled when `VERCEL=1`) |
| `LOG_LEVEL` | `server/`, `ai-service/` | No | `debug`, `info`, `warn`, `error` (defaults to `debug` in dev, `info` in prod) |
| `CORS_ORIGINS` | `server/` | No | Comma-separated allowed browser origins (default `http://localhost:3000,http://127.0.0.1:3000`) |
| `STORAGE_DIR` | `server/` | No | Local disk directory for uploads when Vercel Blob is not configured (default `./storage`) |
| `BLOB_READ_WRITE_TOKEN` | `server/` | Prod | Private Vercel Blob store token (when set, uploads use private Vercel Blob instead of local disk) |
| `MAX_UPLOAD_MB` | `server/`, `ai-service/` | No | Max upload size in MB (default `25`) |
| `PYTHON_AI_SERVICE_URL` | `server/` | Yes | URL of `ai-service/` (local default `http://127.0.0.1:8000`; auto-injected by Vercel service binding in prod) |
| `AI_SERVICE_TOKEN` | `server/`, `ai-service/` | Yes | Shared secret sent in `X-Service-Token` header between `server/` and `ai-service/` |
| `APP_ENV` | `server/`, `ai-service/` | No | `development` or `production` (`production` disables demo accounts) |
| `ENABLE_DEMO_AUTH` | `server/` | No | `1` in local development to seed demo accounts and enable quick-fill on `/login` |
| `DEMO_USER_PASSWORD` | `server/` | Dev only | Password assigned to seeded demo accounts when `ENABLE_DEMO_AUTH=1` |
| `RATE_LIMIT_ENABLED` | `server/` | No | `1` (default) enables login & registration rate limits |
| `AUTH_MAX_FAILED_LOGINS` | `server/` | No | Failed login limit per IP+email window (default `8`) |
| `AUTH_MAX_REGISTRATIONS_PER_HOUR` | `server/` | No | Registration limit per IP per hour (default `30`) |
| `GROQ_API_KEY` | `ai-service/` | Optional | Groq API key; enables question generation, JD analysis, the live interviewer, and (by default) answer evaluation |
| `GROQ_MODEL` | `ai-service/` | Optional | Groq chat model ID (required with `GROQ_API_KEY` to enable LLM mode) |
| `EVAL_PROVIDER` | `ai-service/` | Optional | Answer-evaluation provider: `groq`, `gemini`, `openrouter`, `openai`, or `openai_compatible` (defaults to `groq` when `GROQ_API_KEY` is set) |
| `EVAL_MODEL` | `ai-service/` | Optional | Judge model ID (defaults to `GROQ_MODEL` for `groq`) |
| `EVAL_API_KEY`, `EVAL_BASE_URL` | `ai-service/` | Optional | Judge key (defaults to the provider's own key, e.g. `GEMINI_API_KEY`) and base URL (required for `openai_compatible`) |
| `EVAL_FALLBACK_PROVIDER`, `EVAL_FALLBACK_MODEL` | `ai-service/` | Optional | Second provider tried when the first fails |
| `EVAL_TIMEOUT_S`, `EVAL_MAX_RETRIES`, `EVAL_MAX_WAIT_S` | `ai-service/` | Optional | Judge timeout, retries, and max wait honouring a provider's `retry-after` on 429 |
| `EVAL_ALLOW_HEURISTIC` | `ai-service/` | Dev only | `1` enables a labelled offline keyword rubric when no LLM is configured |
| `GROQ_ASR_MODEL` | `ai-service/` | Optional | Groq Whisper model ID for server-side speech transcription |
| `GROQ_TTS_MODEL`, `GROQ_TTS_VOICE` | `ai-service/` | Optional | Groq TTS model & voice for server-generated interviewer audio |
| `ALLOW_MOCK_ASR` | `server/`, `ai-service/` | No | `0` in production (`1` only in tests/demos) |
| `LIVE_ASR_PROVIDER` | `server/` | No | `auto` (default), `groq_whisper`, `faster_whisper`, or `browser` |
| `LIVE_RECORDING_RETENTION_DAYS` | `server/` | No | Days consented live interview audio is retained before purge (default `30`) |
| `MIGRATE_ON_START` | `server/` | No | `1` to apply pending Drizzle migrations automatically at startup |
| `NEXT_PUBLIC_API_URL` | `frontend/` | Local | Public API base URL (`http://127.0.0.1:4000` locally; defaults to same-origin `""` in production) |

---

## E. Installation Commands

```bash
# 1. Install TypeScript backend dependencies (Express, Drizzle, Pino, @vercel/blob)
cd server && npm install && cd ..

# 2. Install Next.js frontend dependencies
cd frontend && npm install && cd ..

# 3. Create Python virtual environment and install AI service dependencies
cd ai-service
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cd ..
```

---

## F. Database Commands (Drizzle + PostgreSQL)

All commands can be run from the **repository root** (forwarding to `server/`) or directly inside `server/`.

| Task | Root command | `server/` command | Notes |
|---|---|---|---|
| Start embedded PostgreSQL (`:5433`) | `npm run dev:db` | `npm run db:local` | Stores data in `server/.pgdata/` |
| Generate SQL migration after schema edit | `npm run db:generate -- --name <change>` | `npm run db:generate -- --name <change>` | Outputs SQL to `server/drizzle/` — always review before applying |
| Apply pending migrations | `npm run db:migrate` | `npm run db:migrate` | Safe & forward-only; tracks applied hashes in `drizzle.__drizzle_migrations` |
| Inspect connection, migrations & row counts | `npm run db:status` | `npm run db:status` | Runs `server/scripts/db-inspect.ts` |
| Open Drizzle Studio GUI | `npm run db:studio` | `npm run db:studio` | Interactive browser schema & record explorer |
| Run idempotent seed | `npm run db:seed` | `npm run db:seed` | Seeds starter questions, prompts, settings, and dev demo users (when `ENABLE_DEMO_AUTH=1`) |
| Create or promote an admin user | `npm run db:seed -- admin <email> '<pass>'` | `npm run db:seed -- admin <email> '<pass>'` | Hashes password with scrypt |
| Reset local dev database | `npm run db:reset` | `npm run db:reset` | Refuses when `APP_ENV=production` or non-local host |
| Import legacy SQLite data | — | `npm run db:import-sqlite -- ../backend/voxprep.db [--apply]` | Dry-run by default; `--apply` imports in one transaction |

---

## G. Running the Application

### Option 1: Single Command (All Services Together)

From the repository root:

```bash
npm run dev
```

This runs `scripts/dev-all.mjs`, which:
1. Starts embedded PostgreSQL on `127.0.0.1:5433` (if not already listening).
2. Runs `db:migrate` and `db:seed`.
3. Starts the Python FastAPI AI service on `http://127.0.0.1:8000`.
4. Starts the TypeScript Express API on `http://127.0.0.1:4000`.
5. Starts the Next.js 15 frontend on `http://localhost:3000`.
6. Streams prefixed output to your terminal and saves logs under `.dev-logs/`.

### Option 2: Separate Terminals (Full Control)

**Terminal 1 — PostgreSQL (`:5433`)**:
```bash
npm run dev:db
```

**Terminal 2 — Python FastAPI AI Service (`:8000`)**:
```bash
npm run dev:ai
# Equivalent manual command:
# cd ai-service && .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

**Terminal 3 — TypeScript Express Backend (`:4000`)**:
```bash
npm run db:migrate
npm run db:seed
npm run dev:backend
```

**Terminal 4 — Next.js 15 Frontend (`:3000`)**:
```bash
npm run dev:frontend
```

Open `http://localhost:3000`.

### Option 3: Docker Compose

```bash
# Ensure POSTGRES_PASSWORD, SECRET_KEY, and AI_SERVICE_TOKEN are set in .env
docker compose up --build
```

---

## H. Logs and Debugging

### 1. Where Service Logs Go

When running `npm run dev`, every service writes to `.dev-logs/` as well as your terminal:

| Log target | Root tail command | Format |
|---|---|---|
| TypeScript Backend (`server/`) | `npm run logs:backend` | Structured JSON (Pino) with `time`, `level`, `service`, `requestId`, `userId`, `userRole`, `event`, `method`, `path`, `status`, `durationMs` |
| Python AI Service (`ai-service/`) | `npm run logs:ai` | Structured JSON with `timestamp`, `level`, `service`, `request_id`, `action`, `method`, `path`, `status`, `duration_ms` |
| Embedded PostgreSQL | `npm run logs:postgres` | PostgreSQL startup and connection logs |
| Next.js Frontend | `npm run logs:frontend` | Next.js dev server compilation and SSR logs |

### 2. Inspecting Logs with `jq` and Filtering by Level or Request ID

```bash
# Filter backend errors only
npm run logs:backend | jq 'select(.level == "ERROR" or .level == "WARN")'

# Trace a single request across BOTH server and ai-service using X-Request-Id
grep "<request-id>" .dev-logs/server.log .dev-logs/ai-service.log

# Increase verbosity dynamically
LOG_LEVEL=debug npm run dev:backend
LOG_LEVEL=debug npm run dev:ai
```

### 3. Security & Redaction Guarantees

- Pino (`server/src/lib/logger.ts`) and Python `JsonFormatter` (`ai-service/app/logging_config.py`) automatically redact `password`, `passwordHash`, `token`, `access_token`, `secret`, `apiKey`, `authorization`, and `cookie`.
- Request bodies, raw CV contents, and uploaded audio bytes are never logged.

### 4. User Activity & Audit Logs (PostgreSQL + UI)

Meaningful user actions (`register`, `login`, `login_failed`, `logout`, `profile_updated`, `resume_uploaded`, `interview_started`, `interview_completed`, `live_interview_created`, `live_interview_completed`, `practice_answer_submitted`, `candidate_profile_viewed`, `cv_viewed`, `cv_downloaded`, `candidate_note_added`, `candidate_review_status`, `question_created`, `question_updated`, `reviewer_assigned`, `user_updated`, `set_role`) are persisted in `audit_logs` via Drizzle with `user_id`, `user_role`, `action`, `resource_type`, `resource_id`, `detail`, `metadata`, and `created_at`.

- **UI**: Sign in as **Admin** or **Reviewer** and open **Review → Activity Logs** (`/admin/activity`), or (Admin only) **Users & Settings → Audit log** (`/admin/administration?tab=audit`). Search by user, filter by role, event type, and date range, and click resource links directly.
- **API**: `GET /api/staff/activity-logs` (Admins see all; Reviewers see only assigned candidates; Candidates receive `403`) and `GET /api/admin/audit-logs` (Admin only).

---

## I. Database Inspection

### 1. Drizzle Studio (GUI)

```bash
npm run db:studio
```

Opens the Drizzle Studio GUI (it prints a URL to open in your browser). It connects to whichever `DATABASE_URL` is loaded: local embedded Postgres by default.

### 1a. Viewing the Production Database (Neon)

Production data is stored in the Neon Postgres database `voxprep-db`, connected to the Vercel project `voxprep-ai`. To browse or edit production rows in Drizzle Studio:

```bash
# 1. Pull the production env vars into a temporary file (contains secrets: never commit it)
npx vercel env pull .env.production.local --environment production --yes

# 2. Open Drizzle Studio against the production database
DATABASE_URL="$(grep '^DATABASE_URL=' .env.production.local | cut -d= -f2- | tr -d '"')" npm run db:studio

# 3. Same connection, terminal summary instead of the GUI
DATABASE_URL="$(grep '^DATABASE_URL=' .env.production.local | cut -d= -f2- | tr -d '"')" npm run db:status

# 4. Delete the secrets file when you are done
rm .env.production.local
```

You can also use the table viewer in the Neon console (**Vercel Dashboard → Storage → voxprep-db → Open in Neon**). A variable set in the shell, as in steps 2–3, takes precedence over `.env` files, so local data is never mixed in. Edits made in Studio change live production data.

### 2. Quick Terminal Summary (`db:status`)

```bash
npm run db:status
```

Prints PostgreSQL server version, applied Drizzle migrations in `drizzle.__drizzle_migrations`, and row counts for all 34 tables.

### 3. Direct `psql` Inspection

Load `DATABASE_URL` from `.env` (or use `postgresql://voxprep:voxprep@127.0.0.1:5433/voxprep` for local embedded Postgres):

```bash
psql "postgresql://voxprep:voxprep@127.0.0.1:5433/voxprep"
```

Useful `psql` queries:

```sql
-- List all tables
\dt public.*

-- Describe a table schema (e.g., audit_logs or users)
\d public.audit_logs

-- Check Drizzle migration history
SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id;

-- Inspect users and candidate profiles
SELECT u.id, u.email, u.role, u.is_active, cp.target_role, cp.experience_level
FROM users u
LEFT JOIN candidate_profiles cp ON cp.user_id = u.id
ORDER BY u.id;

-- Inspect uploaded CV metadata (never stores raw bytes in DB)
SELECT id, user_id, filename, mime_type, file_size, is_active, storage_path, created_at
FROM resume_documents
ORDER BY created_at DESC LIMIT 20;

-- Inspect mock & live video interview sessions
SELECT id, user_id, title, status, overall_score, created_at
FROM interview_sessions ORDER BY created_at DESC LIMIT 20;

SELECT id, user_id, title, interview_type, status, overall_score, created_at
FROM live_interview_sessions ORDER BY created_at DESC LIMIT 20;

-- Inspect practice question attempts
SELECT pa.id, u.email, qb.topic, pa.source, pa.overall_score, pa.evaluation_mode, pa.created_at
FROM practice_attempts pa
JOIN users u ON u.id = pa.user_id
JOIN question_bank qb ON qb.id = pa.question_id
ORDER BY pa.created_at DESC LIMIT 20;

-- Inspect recent user activity / audit logs
SELECT id, user_id, user_role, action, resource_type, resource_id, detail, created_at
FROM audit_logs
ORDER BY id DESC LIMIT 30;
```

---

## J. Testing

```bash
# 1. Server TypeScript check + PostgreSQL integration tests (real embedded PostgreSQL per test file)
npm --prefix server run typecheck
npm run test:integration

# 2. Frontend unit tests + type/lint/production build
npm --prefix frontend test
npm --prefix frontend run build

# 3. Python AI service tests (real audio/VAD/JiWER/pypdf + mocked Groq + logging/redaction tests)
ai-service/.venv/bin/python -m pytest -q ai-service/tests

# Or run frontend + AI service tests together from root:
npm test
```

Latest verified test results:
- **`server/`**: `tsc --noEmit` clean; **8 test files, 116 tests passed** (9 live AI-service integration tests skipped when `AI_SERVICE_LIVE_URL` is unset), covering Drizzle CRUD, foreign keys/cascades, migrations, JWT auth & revocation, RBAC, reviewer assignment scoping, practice attempts, and structured audit logs.
- **`ai-service/`**: **113 passed**, 5 skipped (optional local ASR engines / live Groq), including LLM-judge and resume/JD document tests.
- **`frontend/`**: **14 passed**, Next.js production build clean (`26/26` routes).

---

## K. Troubleshooting

| Issue | Likely Cause | Fix |
|---|---|---|
| `connect ECONNREFUSED 127.0.0.1:5433` | PostgreSQL is not running | Run `npm run dev:db` in a terminal or use `npm run dev` |
| `DATABASE_URL must be a PostgreSQL URL` | Missing or non-`postgresql://` `DATABASE_URL` | Copy `.env.example` to `.env` and set `DATABASE_URL=postgresql://...` |
| `Migration failed` / schema mismatch | Unapplied Drizzle migration | Run `npm run db:migrate`; inspect `npm run db:status` |
| `EADDRINUSE` on `:3000`, `:4000`, or `:8000` | Another local process holds the port | Inspect with `lsof -iTCP:4000 -sTCP:LISTEN` and stop the conflicting process |
| `SECRET_KEY env var is required` | `.env` missing or incomplete | Set `SECRET_KEY` and `AI_SERVICE_TOKEN` in `.env` |
| `AI service unreachable` | `ai-service` not running or wrong `PYTHON_AI_SERVICE_URL` | Start `npm run dev:ai` and ensure `AI_SERVICE_TOKEN` matches in `.env` |
| `ModuleNotFoundError` in Python | Virtualenv not activated or deps not installed | Recreate `.venv` and run `pip install -r ai-service/requirements.txt` |
| Drizzle Studio won't connect | `DATABASE_URL` missing in `server/` env | Ensure root `.env` exists (loaded by `server/src/config.ts`) or export `DATABASE_URL` |
| Answers show **Evaluation failed** | No judge provider configured, or the provider returned errors | Set `GROQ_API_KEY` + `GROQ_MODEL` (or `EVAL_PROVIDER` + `EVAL_MODEL` + its key) in `.env`, restart `ai-service`, then use **Retry** on the answer |

---

## L. Production Deployment (Vercel)

### 1. Hosting Architecture

VoxPrep AI deploys as a unified **Vercel Services (Beta)** project configured in [`vercel.json`](vercel.json), keeping frontend, API, and private AI compute in sync per deployment:

| Component | Hosting | Exposure |
|---|---|---|
| **Frontend** (`frontend/`) | Vercel (Next.js 15) | Public `/(.*)` |
| **Main Backend** (`server/`) | Vercel Functions (Express 5 + Fluid Compute) | Public `/api/(.*)` and `/health` |
| **AI Service** (`ai-service/`) | Vercel Functions (Python 3.12 FastAPI) | **Private** (reachable only via Vercel Service Binding `PYTHON_AI_SERVICE_URL` + `X-Service-Token`) |
| **Database** | **Neon Postgres** (`voxprep-db`, attached through the Vercel Marketplace) | Private `DATABASE_URL` |
| **File Storage** | Private **Vercel Blob** (`@vercel/blob`) | Private (`access: "private"`); streamed only by authenticated/authorized `server/` routes |

### 2. Required Production Environment Variables (Vercel Project Settings)

Configure these in **Vercel Dashboard → Project → Settings → Environment Variables** (`Production` and `Preview`):

- `DATABASE_URL`: Neon Postgres connection string (`postgresql://...?sslmode=require`). Set automatically by the Neon integration (see below), along with `DATABASE_URL_UNPOOLED`, `PG*` and `POSTGRES_*` aliases that the server does not use.
- `SECRET_KEY` — Strong random JWT secret (never reuse local dev values)
- `AI_SERVICE_TOKEN` — Strong random shared service secret (used by both `server` and `ai`)
- `BLOB_READ_WRITE_TOKEN` — Auto-provisioned when a Vercel Blob store is attached
- `APP_ENV=production`
- `MIGRATE_ON_START=1` — Applies Drizzle migrations automatically on cold start (or run manually before rollout)
- `VERCEL_SUPPORT_LARGE_FUNCTIONS=1` — Enables large Python bundles (`librosa` / `numpy` / `scipy`)
- `AI_SERVICE_SKIP_DOTENV=1`
- AI: `GROQ_API_KEY`, `GROQ_MODEL`, and the `EVAL_*` judge settings (without a provider, answers are saved as *evaluation failed*). Optional: `GROQ_ASR_MODEL`, `GROQ_TTS_MODEL`, `GROQ_TTS_VOICE`
- Do **not** set `NEXT_PUBLIC_API_URL` in production when deploying via Vercel Services — `frontend` defaults to same-origin (`""`) in production so `/api/*` routes seamlessly to `server`.

### 3. Production Database Setup (Neon via Vercel CLI)

This was done once for `voxprep-ai`; repeat it only for a new Vercel project. Run it from the repo root, which is linked to the Vercel project through `.vercel/project.json`:

```bash
npx vercel login                                   # once per machine
npx vercel integration accept-terms neon --yes     # accept Neon's Marketplace terms (once per Vercel team)
npx vercel integration add neon --name voxprep-db \
  -e production -e preview -e development --no-env-pull   # create the DB and set DATABASE_URL
npx vercel env ls                                  # confirm DATABASE_URL is listed
```

Then redeploy so running functions pick up the new variable. A push to `main` also works:

```bash
npx vercel ls --environment production             # find the latest production deployment URL
npx vercel redeploy <deployment-url> --environment production
curl https://voxprep-ai-one.vercel.app/health      # expect {"status":"ok"}
```

With `MIGRATE_ON_START=1`, all tables are created on the first request after deploy, so no manual migration is needed.

Quick end-to-end auth check against production:

```bash
B=https://voxprep-ai-one.vercel.app
curl -X POST $B/api/auth/register -H 'content-type: application/json' \
  -d '{"email":"you@example.com","name":"You","password":"StrongPass123"}'
curl -X POST $B/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"StrongPass123"}'      # returns access_token
curl $B/api/auth/me -H "authorization: Bearer <access_token>"
curl -X POST $B/api/auth/logout -H "authorization: Bearer <access_token>"
```

### 4. Production Database Migrations & Seeding

Migrations normally run automatically (`MIGRATE_ON_START=1`). To run them by hand against production PostgreSQL (never run `db:reset` or `db:push` in production):

```bash
cd server
DATABASE_URL="postgresql://..." npm run build
DATABASE_URL="postgresql://..." npm run migrate:prod
DATABASE_URL="postgresql://..." APP_ENV=production npm run db:seed
DATABASE_URL="postgresql://..." APP_ENV=production npm run db:seed -- admin admin@yourdomain.com 'StrongPasswordHere'
```

### 5. Redeploying & Monitoring

- **Automatic deploys**: Pushing to `main` on GitHub (`Kkt04/VoxPrep`) triggers a production Vercel deployment automatically.
- **Health checks**:
  - `GET /health` → `{ "status": "ok" }` (or `{ "status": "degraded", "database": "unconfigured" }` if `DATABASE_URL` is not yet set)
  - Private AI service `GET /health` & authenticated `GET /v1/health`
- **Production logs**: Inspect structured JSON logs per service (`frontend`, `server`, `ai`) in **Vercel Dashboard → Logs** or via `vercel logs`.

---

## Further Documentation

| Document | Covers |
|---|---|
| [`docs/DATABASE.md`](docs/DATABASE.md) | Drizzle schema, entity map, referential actions, migrations |
| [`docs/AI_SERVICE_CONTRACT.md`](docs/AI_SERVICE_CONTRACT.md) | Stateless AI-service HTTP contract and error codes |
| [`docs/MIGRATION_DRIZZLE.md`](docs/MIGRATION_DRIZZLE.md) | SQLAlchemy/Alembic → Drizzle migration status |
| [`ai-service/README.md`](ai-service/README.md) | AI service endpoints and optional ASR engines |

---

## License

[MIT](LICENSE) © 2026 Kalash Kumari Thakur
