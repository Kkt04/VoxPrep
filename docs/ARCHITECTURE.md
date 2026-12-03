# VoxPrep AI — Architecture

## Layers

```
frontend/ (Next.js 15 App Router, client components)
  src/lib/api/client.ts      fetch wrapper: base URL from env, bearer token, timeouts, 401 → logout
  src/lib/api/modules.ts     typed endpoint functions (authApi, workspaceApi, interviewsApi, speechApi, mlLabApi, adminApi)
  src/lib/api/types.ts       shared response types
  src/components/ui/         design-system primitives (Card, Button, Badge, Tabs, Modal, ConfirmDialog, Empty/Error/Skeleton)
  src/components/layout/     AppShell: role-filtered sidebar, theme toggle, quick "New Interview"
  src/components/interviews/ StartInterviewModal (mode builder), ReplayPanel (replay studio)
  src/components/audio/      WaveformPlayer (seek API, speed, markers, VAD strip)
  src/app/...                pages (see the navigation table below)

backend/app/
  main.py                    app factory, CORS, router registration, dev seed
  core/                      config (.env), db session, security (PBKDF2, JWT), ratelimit
  api/deps.py                current_user, require_roles, ownership helpers, audit()
  api/routes.py              auth, datasets/samples, models, experiments, regression, annotations, speech
  api/routers/workspace.py   profile, assessment, plan, resumes/claims, JDs, question bank, dashboard/progress
  api/routers/interviews.py  sessions, answers, notes, bookmarks, review, compare, history, reports
  api/routers/ml_lab.py      prompt versions, interviewer QA, blind evaluation
  api/routers/admin.py       analytics, users, QA assignments, settings
  services/interview/        question generation (multi-mode, claim-grounded) and evidence-based evaluator
  services/llm/groq_service  Groq client: JSON mode plus Pydantic validation; malformed output → LLMUnavailable → fallback
  services/audio/            signal analysis (librosa/NumPy/SoundFile), speech analytics, waveform peaks
  services/speech/           ASR adapter registry: faster_whisper, vosk, mock (tests only)
  services/evaluation/       WER/CER (JiWER), Cohen's kappa, paired bootstrap regression
  services/workspace/        resume parsing and claims, JD analysis, readiness scoring, plan builder, dashboard aggregation
```

## Key flows

**Answer evaluation** (`POST /api/interviews/{id}/turns/{tid}/answer`)

1. Validate the upload (extension, size, decodable audio). The file is stored under `STORAGE_DIR/interviews/<user>/`.
2. Optional ASR: the adapter is built from the registered, enabled model version for that provider. The transcript replaces typed text.
3. `analyze_speech`: VAD segments, pauses, WPM, fillers, repeated phrases, audio-quality issues, waveform peaks, approximate word timings.
4. WER/CER only when a human-verified `reference_transcript` is supplied.
5. `evaluate_turn_answer`: active (or overridden) prompt version → Groq JSON → Pydantic validation. "Missing" concepts that actually appear in the answer are removed, and evidence quotes must exist in the transcript. If Groq is unconfigured or the output is malformed, the deterministic rubric is used and labelled `heuristic_fallback`.
6. The content score (`technical_score`) and delivery score (`communication_score`) are stored separately. An optional adaptive follow-up turn is created.

**ASR benchmarking**: an experiment freezes a dataset version and runs model A (and optionally B) per sample. It stores hypothesis, WER, CER, latency and errors. Regression uses a paired bootstrap 95% CI and declines a verdict below 5 paired samples.

**Interviewer QA**: real generation plus two identical evaluations on a test input. The checks are pure functions of the output (`_evaluate_qa_checks`), and results are persisted per prompt version.

## Security model

JWT bearer auth; role checks via `require_roles`; owner filtering in every candidate query (non-owned → 404); reviewers cannot review their own interviews; uploads validated and served only through authenticated endpoints; secrets only in `.env` (git-ignored; `NEXT_PUBLIC_*` holds no secrets); audit log for auth, uploads, reviews and admin changes; in-process auth rate limiting.

## Navigation

| Section | Pages |
|---|---|
| Candidate workspace | `/dashboard`, `/workspace/assessment`, `/workspace/profile`, `/workspace/claims`, `/interviews`, `/interviews/[id]` (replay), `/workspace/question-bank`, `/workspace/plan`, `/workspace/progress` |
| Speech intelligence | `/speech-lab` |
| ML evaluation lab (reviewer/admin) | `/ml-lab`, `/ml-lab/blind-eval`, `/ml-lab/interviewer-qa` |
| Reports & admin (reviewer/admin) | `/admin` |
