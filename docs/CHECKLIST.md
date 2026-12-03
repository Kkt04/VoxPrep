# Implementation Status (verified 2026-12-03)

Statuses: **Fully implemented and tested**, **Implemented but not fully tested**, **Partially implemented**, **Not implemented**.

"Tested" means covered by the automated suites (backend pytest 48/48, frontend Vitest 4/4 plus `tsc` plus `next build`) and/or the live HTTP E2E runs against a running server (candidate 39/39, ML lab 19/19 with mock ASR and 17/17 with real faster-whisper and Vosk). Frontend pages were type-checked and production-built, but **not clicked through in a browser** during this pass.

## Phase 1: Core product

| Feature | Status | Evidence / notes |
|---|---|---|
| Auth (register, login, logout, JWT, PBKDF2, roles) | Fully implemented and tested | pytest + E2E (401/403 checks) |
| Auth rate limiting | Fully implemented and tested | in-process limiter; `test_failed_login_rate_limit` |
| Candidate profile (incl. education, languages, companies, goals) | Fully implemented and tested | |
| Readiness assessment (wizard, save progress, review, results) | Fully implemented and tested (API); UI built, not browser-tested | self-report vs objective quiz kept separate; calibration-gap flag |
| Resume upload and parsing (projects, experience, education, achievements) | Fully implemented and tested | `.pdf/.txt/.md` |
| JD analysis | Fully implemented and tested | Groq or labelled heuristic |
| Dashboard (DB-driven, empty/loading/error states) | Fully implemented and tested | E2E checks no fabricated metrics for an empty user |
| Multiple interview modes plus custom builder | Fully implemented and tested | 8 modes combined per session; persona/language/duration persisted and passed to the engine |
| Voice answers (browser 16 kHz WAV recording or upload) | Implemented but not fully tested | upload path E2E-tested; mic capture is browser-only |
| Adaptive follow-ups | Fully implemented and tested | generated from verified missing concepts |
| Evidence-based evaluation (8 rubric dims, evidence, missing/incorrect, suggested answer, provenance) | Fully implemented and tested (heuristic path); Groq path tested with mocked HTTP only | missing concepts and evidence quotes re-checked against the transcript |
| Interview report plus Markdown export | Fully implemented and tested | |

## Phase 2: Candidate improvement

| Feature | Status | Evidence / notes |
|---|---|---|
| Personalized preparation plan (complete/skip/needs-practice, reschedule, notes, weekly summary, regenerate) | Fully implemented and tested (API); UI not browser-tested | |
| Interview replay studio (waveform, speed, sentence seek, filler/pause/issue markers, notes, bookmarks, revision flag) | Implemented but not fully tested | APIs E2E-tested; custom waveform (no WaveSurfer dependency); word timings are approximate (VAD-proportional), as labelled in the UI |
| Interruption detection | Not implemented | single-speaker recordings |
| Speech analytics (WPM, speech/silence, pauses, fillers, repeated phrases, ratio) | Fully implemented and tested | |
| Language detection / code-switching | Not implemented | Whisper returns a language code but it is not surfaced |
| Audio quality (RMS, peak, SNR heuristic, ZCR, spectral, clipping, low volume, silence, corrupt/unsupported) | Fully implemented and tested | |
| Separate content vs delivery evaluation | Fully implemented and tested | |
| Interview comparison and progress tracking (rubric-version guard, attempts history) | Fully implemented and tested (API); charts not browser-tested | |
| Resume claim verification (view/edit/track/deep dive) | Fully implemented and tested | claim isolation tested |
| Question bank (search, filters, pagination, custom questions) | Fully implemented and tested | bookmarks/practice history for bank items: not implemented |
| STAR evaluator | Partially implemented | HR mode expects S/T/A/R concepts and reports gaps; no dedicated STAR scorecard |

## Phase 3: Engineering differentiation

| Feature | Status | Evidence / notes |
|---|---|---|
| ASR benchmarking with 2 distinct engines | Fully implemented and tested (live) | faster-whisper tiny.en: WER 0.173, CER 0.044, ~554 ms; Vosk small-en-us-0.15: WER 0.335, CER 0.092, ~639 ms (5 TTS clips, `say -v Samantha`) |
| Interview ASR uses registered model config | Fully implemented and tested (live) | Whisper WER 0.0, Vosk 0.18 on one clip |
| Model registry / versions / baselines | Fully implemented and tested | |
| Dataset manager (upload, metadata, references, SHA-256 dupes, corrupt detection, versioning, CSV) | Fully implemented and tested | bulk multi-file upload is sequential via the UI |
| Regression testing (paired bootstrap CI, min-sample guard) | Fully implemented and tested (live) | flagged Vosk vs Whisper: ΔWER +0.162, 95% CI 0.073–0.259 |
| Annotations plus reviewer approval plus Cohen's kappa | Fully implemented and tested | |
| Blind human A/B evaluation | Fully implemented and tested | mapping hidden server-side until submission; duplicates → 409 |
| AI interviewer QA plus prompt versioning plus reliability dashboard | Fully implemented and tested (heuristic); not run against live Groq | 11 checks computed from real output; consistency is trivially 100% without an LLM |
| Reviewer mode (human score/comment beside AI) | Fully implemented and tested | reviewers cannot review their own interviews |
| TTS model comparison | Not implemented | |

## Phase 4: Expansion

| Feature | Status |
|---|---|
| Coding workspace / sandboxed execution | Not implemented (deliberately: no untrusted code runs on the API server) |
| Company-specific preparation packs | Partially implemented: JD/company-based sessions only; no verified company question packs |
| Scheduling / reminders / streaks | Not implemented |
| Account self-deletion / retention enforcement | Not implemented (retention is a setting only) |
| Background job queue for ASR | Not implemented (ASR runs synchronously) |

## External services

- **Groq:** the code paths are unit-tested with mocked HTTP. The local `.env` has `GROQ_API_KEY` set but `GROQ_MODEL` empty, so the app currently runs in labelled heuristic mode. A live Groq call was not executed.
- **PostgreSQL / Docker Compose:** configuration present; not executed here (Docker not installed). Migrations were verified on SQLite with 0 schema diffs.
