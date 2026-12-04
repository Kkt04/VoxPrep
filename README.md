# VoxPrep AI

**AI mock interviews, speech intelligence, and speech-model evaluation in one platform.**

VoxPrep AI lets a candidate practise interviews out loud and get feedback they can trust. Each spoken answer is transcribed, scored on an 8-dimension rubric with quotes from what the candidate actually said, and kept separate from *how* they said it (pace, pauses, filler words, audio quality). The same platform also lets engineers benchmark speech-recognition (ASR) models, run blind human reviews, and test the AI interviewer itself.

> **Guiding rule: honest numbers, or no numbers.** VoxPrep never shows a metric it cannot back up. Feedback quotes are verified against the transcript, self-ratings are kept apart from measured skill, and transcription accuracy (WER) is computed only against a human-verified reference.

---

## Contents

1. [Project status](#project-status)
2. [What you can do with it](#what-you-can-do-with-it)
3. [How it works](#how-it-works)
4. [Design decisions, explained](#design-decisions-explained)
5. [Tech stack](#tech-stack)
6. [Repository layout](#repository-layout)
7. [Getting started](#getting-started)
8. [Configuration](#configuration)
9. [Database: PostgreSQL + Drizzle](#database-postgresql--drizzle)
10. [AI video interview](#ai-video-interview)
11. [Testing](#testing)
12. [Optional engines: Groq, faster-whisper, Vosk](#optional-engines-groq-faster-whisper-vosk)
13. [Known limitations](#known-limitations)
14. [Roadmap](#roadmap)
15. [Further documentation](#further-documentation)

---

## Project status

The backend is being migrated, and both versions are in this repository:

| Part | Folder | Status |
|---|---|---|
| Web app | `frontend/` | Next.js 15, blue–purple theme in light and dark. Fully working |
| **New** application API | `server/` | TypeScript + Express + **Drizzle ORM + PostgreSQL**. All original endpoints ported, plus the live video interview API; 103 integration tests pass against a real PostgreSQL |
| **New** AI/speech service | `ai-service/` | Stateless Python FastAPI (audio, ASR, metrics, LLM, interviewer, TTS). 95 tests pass |
| Legacy API | `backend/` | Original Python FastAPI + SQLAlchemy + SQLite. **The frontend currently talks to this one**; 48 tests pass |

The existing pages work on either API. The **AI video interview only exists on the new stack** (Option B), and it has been verified end to end in a real browser against it (see [AI video interview](#ai-video-interview)). On the legacy API the video pages show a setup notice instead of failing. Migration notes: [`docs/MIGRATION_DRIZZLE.md`](docs/MIGRATION_DRIZZLE.md).

---

## What you can do with it

### As a candidate

| Feature | What it does |
|---|---|
| **Readiness assessment** | A 5-minute wizard (with saved progress and review) covering role, experience, self-rated confidence, and a scored technical diagnostic. Self-ratings and quiz results are stored separately, and "calibration gaps" (rated yourself 4/5 but missed the question) are flagged. |
| **Resume & job description** | Upload a PDF/TXT/MD resume. Skills, projects, experience and specific **claims** ("cut API latency by 40%") are extracted. Paste a job description to see matched and missing skills. |
| **AI video interview** | A spoken, turn-by-turn interview with an illustrated AI interviewer ("Ava") next to your own webcam tile. Questions are planned from your resume, projects, experience, goals, focus skills and weak topics from earlier interviews; follow-ups build on what you actually said. Feedback is held until a detailed report at the end. See [AI video interview](#ai-video-interview). |
| **Custom interview builder** | Combine any of **8 modes** (technical, project deep dive, DSA, system design, behavioral, resume-based, stress, rapid fire) with per-mode question counts and minutes, plus persona, language, resume, JD and chosen resume claims. |
| **Voice answers** | Record in the browser (16 kHz WAV) or upload audio. Answers are transcribed, analysed and scored. **Adaptive follow-ups** probe whatever the answer missed. |
| **Evidence-based feedback** | 8 rubric scores (0–10), covered / missing / incorrect concepts, verbatim transcript evidence, an explanation of the gap, and a suggested stronger answer. |
| **Replay studio** | WaveSurfer.js waveform with speed control, click-a-sentence-to-seek transcript, filler/pause/audio-issue markers, timestamped notes, bookmarks, and "mark for revision". |
| **Preparation plan** | A 3–14 day plan built from the assessment, resume, JD gaps and weak interview topics. Tasks can be completed, skipped, flagged or rescheduled, and the plan offers to regenerate as new results arrive. |
| **Progress & comparison** | Trends (content vs delivery, topics, pace and fillers), weakness recurrence, interview-vs-interview comparison per rubric dimension, and first-vs-latest attempts at the same question. |

### As a reviewer or ML engineer

| Feature | What it does |
|---|---|
| **Dataset manager** | Upload audio with human-verified reference transcripts. Includes SHA-256 duplicate detection, corrupt-file rejection, dataset versioning and CSV export. |
| **ASR benchmarking** | Run two genuinely different engines (faster-whisper and Vosk) on the same frozen dataset version and compare WER, CER, latency and failures. |
| **Regression testing** | Compare a candidate model with a baseline using a paired bootstrap 95% confidence interval. With fewer than 5 paired samples it returns "insufficient data" instead of a verdict. |
| **Blind A/B review** | Reviewers rate two anonymised transcripts. Which model produced which stays hidden on the server until they submit. |
| **Interviewer QA** | Tests the AI interviewer with 11 automatic checks: duplicate questions, invented candidate skills, unsupported feedback, false "missing concept" claims, context retention, consistency across repeat runs, and more. Prompt versions can be compared side by side. |
| **Human review & admin** | Reviewers score answers next to the AI score. Admins manage users and roles, QA assignments, settings and audit logs. |

---

## How it works

### Architecture (target)

```mermaid
flowchart LR
  B["Browser<br/>Next.js 15 frontend"] -- "REST + Bearer JWT" --> S["server/<br/>TypeScript API<br/>Express · Zod · Drizzle"]
  S -- "SQL (Drizzle ORM)" --> P[("PostgreSQL")]
  S -- "HTTP + X-Service-Token" --> A["ai-service/<br/>Python FastAPI<br/>(stateless)"]
  A -- "optional" --> G["Groq LLM API"]
  A --> E["faster-whisper · Vosk<br/>librosa · WebRTC VAD · JiWER"]
```

- **`server/` owns all data.** Accounts, interviews, scores, plans and datasets live in PostgreSQL. The schema is defined once, in TypeScript, with Drizzle.
- **`ai-service/` only computes.** It has no database and no user accounts. The server sends it exactly what a job needs (audio bytes, a transcript, the active prompt text, question-bank rows) and stores the structured result it returns.
- **The services authenticate to each other** with a shared secret header (`X-Service-Token`). If the secret is missing, the AI service refuses every request rather than running open.

### What happens when you answer a question

1. **Upload:** the browser sends your recording (or typed answer) to `POST /api/interviews/:id/turns/:turnId/answer`. The server checks file type and size and stores the audio under `STORAGE_DIR`.
2. **Transcribe:** if you chose an ASR engine, the server looks up that engine's *registered* model configuration (the same one the ML Lab benchmarks) and asks the AI service to transcribe.
3. **Analyse delivery:** the AI service computes signal metrics (loudness, SNR, clipping), voice-activity segments, pauses, words per minute, filler words and repeated phrases.
4. **Measure accuracy (only if possible):** WER/CER are computed **only** when you supplied a human-verified reference transcript.
5. **Evaluate content:** the server resolves the active prompt version and the question's expected concepts, and the AI service grades the answer. With Groq configured, the LLM returns JSON that is validated against a strict schema; otherwise a deterministic rubric is used and labelled as such. Either way, two guards run:
   - any "missing" concept that actually appears in the answer is removed
   - any quoted "evidence" that is not verbatim in the transcript is dropped
6. **Store and follow up:** the server saves everything in one database transaction and, if concepts were missed, adds an adaptive follow-up question.

---

## Design decisions, explained

| Decision | Why |
|---|---|
| **Content and delivery are scored separately** | A correct answer can be mumbled, and a fluent answer can be wrong. One blended score would hide which skill to work on. |
| **Feedback must quote the transcript** | LLMs can invent. Verifying every quote and every "missing concept" against the real answer keeps the feedback grounded. |
| **WER only against human-verified references** | Using one model's output as ground truth for another creates circular, meaningless accuracy numbers. |
| **Self-assessment kept apart from measured skill** | Confidence is useful context, but it is not evidence. The readiness profile shows both side by side and flags mismatches. |
| **No verdict without enough data** | Regression tests refuse to declare a winner from fewer than 5 paired samples, and use confidence intervals instead of single averages. |
| **Drizzle as the single source of truth** | One typed schema, reviewed SQL migrations, and type-safe queries. No second ORM competes in the Python service. |
| **Stateless AI service** | Heavy audio and ML work can scale or move to a GPU box independently, and it never needs database credentials. |
| **Revocable sessions** | JWTs carry a `token_version`. Logging out, changing a role or deactivating a user bumps it, so old tokens stop working server-side. |
| **Design tokens for both themes** | Every colour is a CSS variable with a light and a dark value, contrast-checked (text ≥ 4.5:1, control edges ≥ 3:1). Components never hard-code colours, which is what fixed the earlier "invisible button" problems. |

---

## Tech stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Recharts, WaveSurfer.js, Lucide icons |
| Application API | Node.js 22, TypeScript, Express 5, Zod, JWT, Multer |
| Database | PostgreSQL 17, **Drizzle ORM**, Drizzle Kit migrations |
| AI / speech service | Python 3.12, FastAPI, faster-whisper, Vosk, librosa, NumPy, SoundFile, JiWER, WebRTC VAD, pypdf |
| LLM | Groq API (optional; JSON output validated with Pydantic) |
| Testing | Vitest + Supertest (real PostgreSQL via `embedded-postgres`), pytest |
| Deployment | Docker Compose (PostgreSQL, AI service, API, frontend) |

---

## Repository layout

```
voxprep-ai/
├── frontend/                 Next.js web app
│   └── src/
│       ├── app/              pages: landing, auth, dashboard, workspace/*, interviews, speech-lab, ml-lab/*, admin
│       ├── components/       ui/ (design system), landing/, interviews/, audio/, layout/, providers/
│       └── lib/api/          typed API client (one function per endpoint)
├── server/                   NEW TypeScript API (Drizzle + PostgreSQL)
│   ├── src/db/schema/        Drizzle schema: auth, candidate, interviews, mlLab, relations
│   ├── drizzle/              generated + reviewed SQL migrations
│   ├── src/routes/           auth, workspace, interviews, mlLab, admin
│   ├── src/services/         AI-service client, readiness scoring, plan builder, dashboard, ML-lab logic
│   ├── scripts/              local PostgreSQL launcher, SQLite → PostgreSQL importer
│   └── tests/                integration tests (real PostgreSQL) + AI-service test double
├── ai-service/               NEW stateless Python AI/speech service
│   ├── app/api/              /v1 endpoints: audio, asr, metrics, text, llm, qa
│   └── app/services/         audio analysis, ASR adapters, evaluator, Groq client
├── backend/                  LEGACY Python API (SQLAlchemy + Alembic + SQLite), current frontend target
├── docs/                     architecture, database, AI-service contract, migration notes
└── docker-compose.yml
```

---

## Getting started

### Prerequisites

- **Node.js 22+** and npm
- **Python 3.11+** (tested on 3.12)
- **PostgreSQL** for the new stack. No install is needed: `npm run db:local` starts a real PostgreSQL 17 from npm. Homebrew or Docker work too.

### 1. Configure environment

```bash
cp .env.example .env                              # shared config for server/, ai-service/ and docker compose
python3 -c "import secrets; print(secrets.token_urlsafe(48))"   # paste into SECRET_KEY
python3 -c "import secrets; print(secrets.token_urlsafe(32))"   # paste into AI_SERVICE_TOKEN
cp frontend/.env.example frontend/.env.local      # sets NEXT_PUBLIC_API_URL
```

`.env` and `frontend/.env.local` are git-ignored. Never commit real keys.

### Option A: run the app as it works today (legacy backend)

```bash
# Terminal 1: legacy API on :8000
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
python -m uvicorn app.main:app --reload

# Terminal 2: web app on :3000 (frontend/.env.local → NEXT_PUBLIC_API_URL=http://127.0.0.1:8000)
cd frontend && npm install && npm run dev
```

Open http://localhost:3000. API docs: http://127.0.0.1:8000/docs.

### Option B: new architecture (PostgreSQL + Drizzle)

```bash
# Terminal 1: PostgreSQL 17 on :5433 (data kept in server/.pgdata)
cd server && npm install && npm run db:local

# Terminal 2: AI/speech service on :8000 (internal; the browser never calls it)
cd ai-service
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 3: TypeScript API on :4000
cd server
npm run db:migrate          # apply reviewed migrations
npm run db:seed             # question bank, prompt versions, settings (+ dev demo users)
npm run dev

# Terminal 4: web app on :3000. Set frontend/.env.local → NEXT_PUBLIC_API_URL=http://127.0.0.1:4000
cd frontend && npm run dev
```

> Options A and B both use port 8000 (legacy API vs. AI service), so run one at a time.

### Option C: Docker Compose

```bash
# .env must define POSTGRES_PASSWORD, SECRET_KEY and AI_SERVICE_TOKEN
docker compose up --build
```

This starts PostgreSQL, the AI service (internal network only), the API on :4000 (migrations run on startup) and the web app on :3000.

### Demo accounts (development only)

Set `APP_ENV=development`, `ENABLE_DEMO_AUTH=1` and `DEMO_USER_PASSWORD` in `.env`. Seeding then creates `candidate@voxprep.local`, `reviewer@voxprep.local` and `admin@voxprep.local`, and the login page offers to fill them in. All of this is disabled when `APP_ENV=production`.

---

## Configuration

All settings live in the root `.env` (template: [`.env.example`](.env.example)).

| Variable | Used by | Purpose |
|---|---|---|
| `DATABASE_URL` | server | `postgresql://user:password@host:port/db` |
| `SECRET_KEY`, `TOKEN_MINUTES` | server | JWT signing key and lifetime |
| `PORT`, `CORS_ORIGINS` | server | API port (4000) and allowed browser origins |
| `STORAGE_DIR`, `MAX_UPLOAD_MB` | server, ai-service | Where uploads are stored; upload size limit |
| `PYTHON_AI_SERVICE_URL`, `AI_SERVICE_TOKEN` | server, ai-service | AI service address and shared secret |
| `GROQ_API_KEY`, `GROQ_MODEL` | ai-service | **Both** required to enable the LLM; otherwise a labelled heuristic is used |
| `ALLOW_MOCK_ASR` | ai-service, server | `1` only for tests/demos. The mock engine is not a real model |
| `VAD_BACKEND`, `VAD_AGGRESSIVENESS` | ai-service | Voice-activity detection: WebRTC (if installed) or energy-based |
| `APP_ENV`, `ENABLE_DEMO_AUTH`, `DEMO_USER_PASSWORD` | server | Dev-only demo accounts |
| `RATE_LIMIT_ENABLED`, `AUTH_MAX_FAILED_LOGINS`, `AUTH_MAX_REGISTRATIONS_PER_HOUR` | server | Login/registration rate limiting |
| `LIVE_ASR_PROVIDER` | server | Speech-to-text for video interview answers: `auto` (default), `groq_whisper`, `faster_whisper`, or anything else for the browser's own recognition |
| `GROQ_ASR_MODEL` | ai-service | Whisper model id for `groq_whisper` (with `GROQ_API_KEY`) |
| `GROQ_TTS_MODEL`, `GROQ_TTS_VOICE` | ai-service | Server voice for the interviewer (with `GROQ_API_KEY`); otherwise the browser voice is used |
| `LIVE_RECORDING_RETENTION_DAYS` | server | Days to keep consented answer audio after an interview ends (default 30; purge runs at startup and every 6 h) |
| `NEXT_PUBLIC_API_URL` | frontend (`frontend/.env.local`) | Which API the browser calls. Contains no secrets. Use `http://127.0.0.1:4000` for the video interview |

---

## Database: PostgreSQL + Drizzle

The schema lives in [`server/src/db/schema/`](server/src/db/schema): 30 tables with foreign keys, indexes, unique constraints and CHECK constraints (for example, a role must be `candidate`, `reviewer` or `admin`, and scores must be 0–100). Full entity map: [`docs/DATABASE.md`](docs/DATABASE.md).

```bash
cd server
npm run db:generate -- --name <change>    # after editing the schema: generate a SQL migration, then REVIEW it
npm run db:migrate                        # apply migrations
npm run db:seed                           # idempotent seed (safe to re-run)
npm run db:seed -- admin you@example.com 'StrongPass123'   # create or promote an admin
npm run db:studio                         # browse data in Drizzle Studio
npm run db:push                           # development only, never in production
```

**Bringing over existing data:** a one-off importer copies the legacy SQLite database into PostgreSQL in a single transaction. It preserves IDs, continues the ID sequences, copies uploaded files and verifies row counts. Existing passwords keep working because the password-hash format is identical.

```bash
npm run db:import-sqlite -- ../backend/voxprep.db           # dry run: shows what would be imported
npm run db:import-sqlite -- ../backend/voxprep.db --apply   # import into an empty, migrated database
```

Migrations are forward-only. Take a `pg_dump` before migrating a production database, and undo a change with a new migration.

---

## AI video interview

### How to run one

1. Start the new stack (Getting started → Option B) and set `frontend/.env.local` → `NEXT_PUBLIC_API_URL=http://127.0.0.1:4000`.
2. Optional: set `GROQ_API_KEY` + `GROQ_MODEL` (LLM interviewer), `GROQ_ASR_MODEL` (server transcription) and `GROQ_TTS_MODEL` + `GROQ_TTS_VOICE` (server voice) in `.env`, then restart ai-service and server. Everything works without them, with labelled fallbacks.
3. Open **AI Video Interview** in the sidebar (or "Start AI video interview" on the dashboard). Choose role, type (HR / Technical / Behavioral / Project-based / Mixed), difficulty, duration, resume, focus skills and interests. The form is prefilled from your profile. Tick the box only if you want your answer audio kept for playback.
4. **Prepare interview** builds the plan. The lobby shows it with a camera and mic check. **Join and start**: Ava greets you, explains the format and asks the first question.
5. Answer out loud; about 2 seconds of silence ends your turn, or press **Done answering**. You can also **Type**, **Skip**, **Repeat**, pause, toggle captions, camera and mic, or end at any time. Reloading or leaving the page pauses the interview, and **Rejoin** continues where you stopped.
6. At the end you get the report: overall, technical, communication, problem-solving and relevance scores; strengths and improvements; per-question feedback with verbatim evidence; missing concepts; follow-up prep; measured delivery; the transcript; and audio playback if you consented.

### How it works

```
Browser (Next.js)                        server/ (TypeScript, source of truth)           ai-service/ (stateless)
 camera → stays in the browser            /api/live-interviews/*                          /v1/interviewer/plan|next|report
 mic → VAD → 16 kHz WAV per answer ──────▶ auth + ownership, Zod validation,  ──────────▶ /v1/asr/transcribe (groq_whisper / faster_whisper)
 browser SpeechRecognition (captions)      state machine + optimistic seq lock,           /v1/speech/analyze (pace, fillers, pauses)
 interviewer voice ◀── server TTS or ──── PostgreSQL (sessions, messages, report),       /v1/tts/synthesize
                       speechSynthesis     consented audio + retention purge
```

- **Interview loop:** greeting, then for each turn: question, answer, transcription, analysis, and then a follow-up, the next topic or the close. The engine adapts difficulty (1–3) from answer depth and keeps a follow-up budget per topic. It asks again after silence, then moves on. A "can you repeat that?" request is detected and handled.
- **The LLM proposes, code disposes:** with Groq, questions and follow-ups are generated, then checked. Quotes must appear in the answer, "missing" concepts the answer did mention are dropped, background claims not found in your records are removed, evaluative words are stripped from mid-interview utterances, and repeated questions are replaced. Scores are computed from the per-answer analyses, never invented by the narrative.
- **Concurrency and recovery:** each answer carries `expected_seq`. A stale or duplicate submit after a reconnect gets `409`, and the client resyncs. A failed upload keeps the answer so you can retry. Pausing excludes the pause from interview time.
- **Modular avatar:** `components/video/InterviewerAvatar.tsx` defines an `AvatarRenderer` interface (`state`, live voice level). The built-in renderer is an illustrated, clearly synthetic interviewer whose mouth follows the real audio level. A provider-streamed avatar can be plugged in later without touching the interview logic.

### What is real, what is a fallback, what is not built

| | Status |
|---|---|
| Setup, plan from your own data, lobby device check, turn-taking room, pause/resume, reconnect and session recovery, typed fallback, report, consent, deletion, retention purge | **Fully implemented**, covered by server and ai-service tests and a browser run (headless Chrome with a synthetic microphone and camera) |
| Interviewer questions and follow-ups | **Rule-based without `GROQ_API_KEY`** (labelled "Rule-based interviewer"): built from your resume, profile, question bank and keyword analysis. LLM-driven with Groq |
| Transcribing spoken answers | **Credential- or install-dependent:** Groq Whisper (`GROQ_ASR_MODEL`) or local faster-whisper. Otherwise the browser's own recognition (Chrome/Edge/Safari; it may need internet). If neither can transcribe, the room says so and switches to typed answers instead of pretending |
| Interviewer voice | **Credential-dependent** server voice (`GROQ_TTS_MODEL`, `GROQ_TTS_VOICE`); otherwise your system voice via `speechSynthesis`, where the mouth movement is approximated from word boundaries |
| Delivery metrics | Measured from answer audio and transcript only: pace (WPM), fillers, pauses, answer length |
| **Not implemented, by design** | Video recording or video analysis; any confidence, emotion or personality inference; a photoreal or "human" avatar stream |
| Not implemented yet | Streaming (partial-result) ASR, barge-in while Ava is speaking, and a third-party avatar provider |

### Privacy

- Camera video never leaves the browser. Each answer's audio is sent for transcription and delivery metrics and is **discarded unless you opted in** on the setup screen.
- Consented answer audio is playable only by its owner (`404` for anyone else) and is deleted `LIVE_RECORDING_RETENTION_DAYS` after the interview ends. The report offers **Delete recordings** (keeps transcript and report) and **Delete interview** (removes everything).
- API keys live only in the server-side `.env`; the browser talks only to `server/`.

---

## Testing

```bash
cd server && npm run typecheck && npm test    # integration tests on a real PostgreSQL (AI service mocked)
cd ai-service && python -m pytest -q          # audio + metrics run for real; Groq calls are mocked
cd backend && .venv/bin/python -m pytest -q   # legacy API
cd frontend && npx tsc --noEmit && npm test && npm run build
```

Latest results:

| Suite | Result | What is real vs mocked |
|---|---|---|
| `server/` | **103 passed** (9 live tests skipped) | Real PostgreSQL 17 with a fresh migrated database per test file; the AI service is a documented test double |
| `ai-service/` | **95 passed** (5 skipped: live or optional engines) | Real audio analysis, VAD, JiWER and PDF parsing; Groq mocked via `httpx.MockTransport` |
| `backend/` | **48 passed** | SQLite; Groq mocked |
| `frontend/` | **14 passed**, type check and production build clean | Unit tests: API client contract, WAV encoding, the voice-activity detector |
| Browser run (manual, not in CI) | Dashboard, setup, lobby, greeting, VAD end-of-turn, typed answer with follow-up, pause/resume, reload recovery, report, dark theme and mobile all passed, with no console errors | Real Chrome, server, PostgreSQL and ai-service (rule-based, no keys); synthetic mic and camera injected because headless Chrome's fake devices are silent |

Live tests (no mocks) are opt-in:

```bash
# TypeScript client → real Python AI service
AI_SERVICE_LIVE_URL=http://127.0.0.1:8000 AI_SERVICE_TOKEN=<token> DATABASE_URL=postgresql://unused@127.0.0.1/unused \
  npx vitest run tests/aiService.live.test.ts    # includes interviewer plan → next → report and TTS (9 passed)
# Real faster-whisper transcription of a spoken clip (macOS `say`)
cd ai-service && RUN_LIVE_ASR=1 python -m pytest -q -m live
```

Manually verified benchmark (5 spoken clips, verified references): **faster-whisper tiny.en** WER 0.173 / CER 0.044 vs **Vosk small-en** WER 0.335 / CER 0.092. The regression test flagged Vosk as worse with a 95% CI of 0.073–0.259.

---

## Optional engines: Groq, faster-whisper, Vosk

None of these are required to run the app.

- **Groq (LLM feedback):** set `GROQ_API_KEY` and `GROQ_MODEL` (pick a model at console.groq.com). Without them, evaluation uses a deterministic keyword rubric that is clearly labelled `heuristic_fallback` in the UI.
- **faster-whisper:** `pip install faster-whisper` in the AI service, then register a model in the ML Lab with provider `faster_whisper` and config `{"model_size": "tiny.en"}`. The model downloads on first use; set `HF_HOME` to choose the cache folder.
- **Vosk** (a different, Kaldi-based engine): `pip install vosk`, download a model such as `vosk-model-small-en-us-0.15`, and register provider `vosk` with config `{"model_path": "/absolute/path"}`.

---

## Known limitations

- **Migration not finished:** the legacy `backend/` still exists. The AI video interview needs the new TypeScript API.
- **Video interview on the legacy API:** not available; the pages show a setup notice. Video-interview results do not yet feed the dashboard's legacy "Interviews completed" and trend cards (they appear in their own dashboard card).
- **Turn-based speech:** answers are transcribed after each turn, not streamed, so expect a pause of a few seconds while Ava "thinks". You can't interrupt Ava while she speaks (use Pause or Repeat).
- **Synchronous ASR:** transcription runs inside the request (no job queue yet), so long recordings make the request wait.
- **Approximate word timings:** replay timings are spread across detected speech segments, not taken from ASR word timestamps. The UI says so.
- **Heuristic fallback:** without an LLM key, evaluation is a deterministic rubric. It is honest but less nuanced, and its "consistency" is trivially perfect.
- **Per-process rate limiting:** limits live in memory; use Redis for multi-instance deployments.
- **Not implemented:** language and code-switching detection, text-to-speech model comparison, a sandboxed coding workspace, verified company question packs, account self-deletion, and enforced retention outside video-interview recordings. STAR scoring is partial (concept-based, with no dedicated scorecard).

---

## Roadmap

1. Switch the frontend to the new API and remove the legacy `backend/` (SQLAlchemy and Alembic).
2. Background job queue for transcription and audio analysis.
3. Real ASR word timestamps (faster-whisper `word_timestamps=True`).
4. Redis-backed rate limiting; account data export and deletion.
5. Playwright end-to-end tests in CI with a PostgreSQL service (the video-interview browser flow is already scripted locally).
6. Streaming ASR and barge-in for the video interview; an optional streamed avatar provider behind `AvatarRenderer`.

---

## Further documentation

| Document | Covers |
|---|---|
| [`docs/DATABASE.md`](docs/DATABASE.md) | Drizzle schema, entity map, referential rules, migrations, seeding |
| [`docs/AI_SERVICE_CONTRACT.md`](docs/AI_SERVICE_CONTRACT.md) | Every AI-service endpoint, its inputs, outputs and error codes |
| [`docs/MIGRATION_DRIZZLE.md`](docs/MIGRATION_DRIZZLE.md) | Migration plan and status |
| [`ai-service/README.md`](ai-service/README.md) | Running and configuring the AI service |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/API.md`](docs/API.md), [`docs/CHECKLIST.md`](docs/CHECKLIST.md) | The legacy Python backend's architecture, endpoint list and feature checklist (pre-migration) |

---

## License

[MIT](LICENSE) © 2026 Kalash Kumari Thakur
