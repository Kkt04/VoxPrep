# Implementation checklist (honest status)

Test run in build sandbox: `cd backend && python -m pytest -q` -> **35 passed** (SQLite, mock ASR, mocked Groq HTTP).

## Fully implemented AND tested (automated)
- Registration/login (PBKDF2 hashing, JWT, expiry), protected endpoints, role checks, no self-promotion to admin
- Dataset create/soft-delete, audio upload validation (type, size, corruption, duplicate hash), metadata extraction, CSV export, dataset versioning (bump per upload)
- Cross-user isolation on datasets/samples/audio/annotations (404 for non-owners)
- Audio analysis: RMS, peak, ZCR, spectral centroid/rolloff, heuristic SNR, energy VAD segments, issues (silence, clipping, dropout, low volume, long pause, leading/trailing silence, abrupt end, noise, invalid sample rate, too short)
- WER/CER via jiwer (rejects empty reference; never computed without a provided reference)
- A/B experiments (identical audio to A and B, frozen config snapshot, latency, failure capture), identical-model rejection
- Regression detection (paired bootstrap 95% CI + thresholds; small differences not flagged; insufficient-data verdict)
- Annotations (labels, timestamp validation, review flow, no self-approval, ownership), Cohen's kappa function
- Groq service (config error, retries on 429/5xx, Pydantic validation of structured output) - tested against a MOCKED HTTP transport only
- Audit logging of auth/admin/experiment actions

## Implemented but NOT executed in sandbox
- `FasterWhisperAdapter`, `VoskAdapter` (real ASR; model downloads blocked in sandbox)
- PostgreSQL via docker-compose, Dockerfile (Docker not available in sandbox)
- Real Groq calls (no API key in sandbox)
- `scripts/seed_admin.py`

## Partially implemented
- Interview engine: only Groq question generation endpoint (`/api/interview/questions`)
- Annotation agreement endpoint (first label per sample only)

## NOT implemented
- Entire Next.js frontend (all 29 pages, waveform UI, mic recording)
- Alembic migrations (tables created with `create_all`)
- Resume/JD parsing, follow-ups, answer evaluation, TTS, speech-analytics-per-answer (WPM, fillers), interview replay
- Password reset, profile management, question bank, progress/analytics dashboards, PDF reports
- Blind A/B voting UI/API, multilingual benchmark views, evaluation campaigns, rate limiting, retention settings
- Silero/WebRTC VAD (energy VAD used), background job queue (experiments run synchronously)
- Levels 3-4 features
