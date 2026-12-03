# VoxPrep AI

AI mock-interview, speech-intelligence and model-evaluation platform.

> **Architecture migration in progress.** The application backend is moving from Python/SQLAlchemy (`backend/`) to TypeScript + Drizzle ORM + PostgreSQL (`server/`), with Python kept as a stateless AI/speech service (`ai-service/`).
> - **Done and tested:** schema, migrations, auth and admin.
> - **In progress:** porting the remaining routers.
>
> Until the port is complete, `backend/` still runs the full app. See [`docs/MIGRATION_DRIZZLE.md`](docs/MIGRATION_DRIZZLE.md).

## Architecture

```
Next.js 15 frontend (React, TS, Tailwind, Recharts, WaveSurfer.js, Lucide)       :3000
        │  REST + Bearer JWT   (NEXT_PUBLIC_API_URL)
        ▼
TypeScript API: server/  (Node 22, Express 5, Zod, Drizzle ORM)                  :4000
   │  owns ALL persistence: auth, profiles, assessments, resumes/JDs, interviews,
   │  evaluations, plans, dashboard, model registry, datasets, experiments, admin
   ├── PostgreSQL 17  ← Drizzle schema (server/src/db/schema) + Drizzle Kit migrations
   └── X-Service-Token ──►  Python AI service: ai-service/  (FastAPI, stateless) :8000
                              audio analysis (librosa/NumPy/SoundFile), VAD, speech analytics,
                              ASR (faster-whisper, Vosk), WER/CER (JiWER), bootstrap stats,
                              resume parsing, Groq LLM (questions, evaluation, JD, reports)
```

The Python service has **no database and no ORM**. The TypeScript backend sends it only the data a computation needs and stores the results through Drizzle. Contract: [`docs/AI_SERVICE_CONTRACT.md`](docs/AI_SERVICE_CONTRACT.md).

## Prerequisites

- Node.js 22+ and npm
- Python 3.11+ (tested with 3.12)
- PostgreSQL 16/17. Pick one:
  - **No install:** `cd server && npm run db:local` starts a real PostgreSQL 17 from the `embedded-postgres` npm package (data in `server/.pgdata`, port 5433).
  - **Homebrew:** `brew install postgresql@17 && brew services start postgresql@17`
  - **Docker:** `docker compose up db`

## 1. Configure environment

```bash
cp .env.example .env                                   # root .env, read by server/, ai-service/ and docker compose
python3 -c "import secrets; print(secrets.token_urlsafe(48))"   # → SECRET_KEY
python3 -c "import secrets; print(secrets.token_urlsafe(32))"   # → AI_SERVICE_TOKEN (shared by server + ai-service)
cp frontend/.env.example frontend/.env.local           # NEXT_PUBLIC_API_URL=http://127.0.0.1:4000
```

| Variable | Used by | Purpose |
|---|---|---|
| `DATABASE_URL` | server | `postgresql://user:password@host:port/db` (credentials only here, never in frontend code) |
| `SECRET_KEY`, `TOKEN_MINUTES` | server | JWT signing / lifetime |
| `PORT`, `CORS_ORIGINS`, `STORAGE_DIR`, `MAX_UPLOAD_MB` | server | API port, allowed origins, upload storage |
| `PYTHON_AI_SERVICE_URL`, `AI_SERVICE_TOKEN` | server, ai-service | Service-to-service URL and shared secret |
| `GROQ_API_KEY`, `GROQ_MODEL` | ai-service | Both required for Groq. Without them the app uses a labelled heuristic fallback |
| `ALLOW_MOCK_ASR` | ai-service, server | `1` only for tests/demo |
| `APP_ENV`, `ENABLE_DEMO_AUTH`, `DEMO_USER_PASSWORD` | server | Dev-only demo accounts |
| `RATE_LIMIT_ENABLED`, `AUTH_MAX_FAILED_LOGINS`, `AUTH_MAX_REGISTRATIONS_PER_HOUR` | server | Auth rate limiting |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | docker compose | Database container |

## 2. Database: Drizzle ORM + Drizzle Kit

Schema (single source of truth): `server/src/db/schema/` (`auth.ts`, `candidate.ts`, `interviews.ts`, `mlLab.ts`, `relations.ts`). Config: `server/drizzle.config.ts`. Migrations: `server/drizzle/`. Details: [`docs/DATABASE.md`](docs/DATABASE.md).

```bash
cd server
npm install

npm run db:local                 # (optional) start local PostgreSQL 17 on :5433. Leave it running in its own terminal

npm run db:migrate               # apply reviewed migrations in server/drizzle/ to DATABASE_URL
npm run db:seed                  # idempotent seed: question bank, prompt versions, settings, dev demo users
npm run db:seed -- admin you@example.com 'StrongPass123'   # create/promote an admin

npm run db:generate -- --name add_something   # after editing src/db/schema/*.ts: generate a new SQL migration
                                              # → REVIEW the generated file in server/drizzle/ before applying
npm run db:migrate                            # apply it
npm run db:studio                             # Drizzle Studio (browse/edit data)
npm run db:push                               # DEV ONLY: sync schema without a migration file. Never use in production
```

**Import existing data from the old SQLite database** (one-off, single transaction, preserves IDs and copies stored files):

```bash
npm run db:import-sqlite -- ../backend/voxprep.db           # dry run: prints row counts, writes nothing
npm run db:import-sqlite -- ../backend/voxprep.db --apply   # import into an empty, migrated database
```

**Rollback:** Drizzle migrations are forward-only. Take a `pg_dump` before migrating production, and revert with a new migration (or a restore). Never edit an applied migration.

## 3. Run all services locally (4 terminals)

```bash
# Terminal 1: PostgreSQL (skip if you use Homebrew/Docker Postgres)
cd server && npm run db:local

# Terminal 2: Python AI service  → http://127.0.0.1:8000  (internal; not called by the browser)
cd ai-service
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 3: TypeScript API  → http://127.0.0.1:4000
cd server && npm install && npm run db:migrate && npm run db:seed && npm run dev

# Terminal 4: Next.js frontend → http://localhost:3000
cd frontend && npm install && npm run dev
```

Production build of the API: `cd server && npm run build && npm run migrate:prod && npm start`.

## 4. Docker Compose (PostgreSQL + AI service + API + frontend)

```bash
# .env must define POSTGRES_PASSWORD, SECRET_KEY and AI_SERVICE_TOKEN
docker compose up --build
```

`server` runs `node dist/src/db/migrate.js` before starting. The `ai` service is exposed only on the internal Docker network.

## 5. Tests

```bash
# TypeScript API: integration tests against a REAL PostgreSQL 17 (embedded-postgres; a fresh,
# migrated database per test file). The Python AI service is MOCKED in these (tests/fakeAi.ts).
cd server && npm run typecheck && npm test

# Live service-to-service tests (real TS client → real Python service, no mocks):
AI_SERVICE_LIVE_URL=http://127.0.0.1:8000 AI_SERVICE_TOKEN=<token> npx vitest run tests/aiService.live.test.ts

# Use an existing PostgreSQL instead of the embedded one (e.g. CI):
TEST_DATABASE_ADMIN_URL=postgresql://postgres:postgres@localhost:5432/postgres npm test

# Python AI service (Groq calls mocked with httpx MockTransport; audio/metrics are real computations)
cd ai-service && python -m pytest -q

# Frontend
cd frontend && npx tsc --noEmit && npm test && npm run build
```

## Optional speech engines

- **faster-whisper:** `pip install faster-whisper` in `ai-service/`, then register a model in the ML Lab with provider `faster_whisper` and config `{"model_size": "tiny.en"}`.
- **Vosk (Kaldi, a genuinely different engine):** `pip install vosk`, download e.g. `vosk-model-small-en-us-0.15`, and register provider `vosk` with config `{"model_path": "/abs/path"}`.

## Demo accounts (development only)

With `APP_ENV=development`, `ENABLE_DEMO_AUTH=1` and `DEMO_USER_PASSWORD` set, `npm run db:seed` (and API startup) creates `candidate@`, `reviewer@` and `admin@voxprep.local`. These are disabled in production.

## Further docs

[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/DATABASE.md`](docs/DATABASE.md) · [`docs/AI_SERVICE_CONTRACT.md`](docs/AI_SERVICE_CONTRACT.md) · [`docs/API.md`](docs/API.md) · [`docs/CHECKLIST.md`](docs/CHECKLIST.md) · [`docs/MIGRATION_DRIZZLE.md`](docs/MIGRATION_DRIZZLE.md)
