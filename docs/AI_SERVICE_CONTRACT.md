# AI / Speech Service Contract (Python FastAPI, `ai-service/`)

The Python service is **stateless**: no database, no ORM, no user accounts. The TypeScript backend (`server/`) owns persistence through Drizzle and calls this service with exactly the data a computation needs. The typed caller is `server/src/services/aiClient.ts`; the test double is `server/tests/fakeAi.ts`.

## Transport & auth

- Base URL: `PYTHON_AI_SERVICE_URL` (default `http://127.0.0.1:8000`). Default bind is `127.0.0.1`, so the service is not exposed publicly.
- Every `/v1/*` request must carry `X-Service-Token: <AI_SERVICE_TOKEN>`, compared in constant time. A missing or wrong token gets `401`. If `AI_SERVICE_TOKEN` is unset, the service refuses all `/v1/*` calls with `503` (fail closed).
- Errors use `{"detail": "..."}`. `422` means bad input (undecodable audio, unsupported format). `415` means unsupported file type. `503` means a dependency is unavailable (Groq unconfigured, ASR engine not installed). `502` means an upstream engine failed.
- Multipart endpoints take the file in field `file`.

## Endpoints

| Method & path | Input | Output |
|---|---|---|
| `GET /v1/health` | (token required) | `{status, groq_configured, groq_model, asr_providers: {faster_whisper: bool, vosk: bool, mock: bool}, vad: "webrtc"\|"energy"}` |
| `POST /v1/audio/inspect` | multipart `file` | `{duration_s, sample_rate, channels}`, or 422 if corrupt/undecodable, 415 if the extension is not wav/flac/mp3 |
| `POST /v1/audio/analyze` | multipart `file` | `{metrics:{duration_s, sample_rate, channels, rms_dbfs, peak, zero_crossing_rate, spectral_centroid_hz, spectral_rolloff_hz, snr_db_heuristic, speech_duration_s, speech_ratio, vad_threshold_db, vad_type}, segments:[{kind, start_s, end_s}], issues:[{type, severity, start_s, end_s, description}], note}` |
| `POST /v1/audio/waveform?num_peaks=120` | multipart `file` | `{peaks: number[]}` (0..1) |
| `POST /v1/speech/analyze` | multipart `file` (optional) + form `transcript` | `{word_count, speaking_rate_wpm, speech_duration_s, silence_duration_s, speech_to_silence_ratio, filler_count, filler_rate_per_min, filler_breakdown, repeated_phrases, pause_count, avg_pause_s, longest_pause_s, audio_quality_status, audio_analysis (as /audio/analyze or null), waveform_peaks, word_timestamps:[{word, start_s, end_s, alignment}]}` |
| `POST /v1/asr/transcribe` | multipart `file`, form `provider` (`faster_whisper`\|`vosk`\|`mock`), `config` (JSON string), optional `language` | `{text, latency_ms, language, provider}`. `mock` only when `ALLOW_MOCK_ASR=1`. 503 if the engine is not installed, 502 if the engine raises |
| `POST /v1/metrics/wer` | `{reference, hypothesis}` | `{wer, cer, transcript_diff:{missing_words, extra_or_repeated_words}}` |
| `POST /v1/metrics/kappa` | `{a: [], b: []}` | `{kappa: number\|null}` |
| `POST /v1/metrics/compare-runs` | `{base:[{sample_id, wer, cer, latency_ms, failed}], cand:[...], wer_threshold}` | paired-bootstrap regression result (same shape the old `/api/regression` stored in `metrics`: `n_common, n_scored, alerts, is_regression, verdict?, wer?{baseline_mean, candidate_mean, mean_delta, ci95, threshold}, latency?{...}, failure_rate?{...}`) |
| `POST /v1/text/resume` | multipart `file` (.pdf/.txt/.md) | `{text, skills, summary, projects, experience, education, achievements, claims:[{claim_type, title, claim_text, technologies, quantified_impact}]}` |
| `POST /v1/text/skills` | `{text}` | `{skills}` |
| `POST /v1/llm/jd-analyze` | `{jd_text, resume_skills, resume_summary}` | `{analysis_mode: "groq"\|"heuristic_fallback", extracted_skills, key_requirements, matched_skills, missing_skills, match_score, analysis_summary}` |
| `POST /v1/llm/questions/simple` | `{resume_summary, jd_summary, n, difficulty}` | Groq question set `{questions:[...]}`; **503 if Groq is not configured** |
| `POST /v1/llm/questions/session` | `{target_role, difficulty, n, resume_text, jd_text, focus_topics, modes:[{mode,count,duration_minutes}], persona, language, claims:[{claim_type,title,claim_text,technologies}], question_bank:[{topic,difficulty,category,question_text,expected_points,tags}], prompt:{version, system_prompt\|null}}` | `{questions:[{question, topic, difficulty, grounded_in, interview_mode, expected_concepts}], mode: "groq"\|"question_bank_fallback", prompt_version}` |
| `POST /v1/llm/evaluate` | `{question, topic, answer_text, speech_metrics, interview_mode, expected_concepts, resume_summary, jd_summary, allow_followup, prompt}` | `{technical_score, communication_score, overall_score, rubric_scores (8 dims 0-10), correct_concepts, missing_concepts, incorrect_statements, explanation_gap, transcript_evidence, suggested_answer, feedback, followup_question, evaluation_mode, prompt_version, model_identifier}`. Missing concepts and evidence quotes are re-verified against the answer |
| `POST /v1/llm/report` | `{title, target_role, turns:[evaluated turn dicts], prompt}` | `{report_summary, strengths, improvements, recommended_topics, skill_scores, evaluation_mode, prompt_version}` |
| `POST /v1/qa/checks` | `{target_role, resume_text, jd_text, sample_answer, modes, questions, evaluation, evaluation_repeat, valid_schema}` | `{checks:{valid_schema, no_duplicates, resume_relevant, jd_relevant, mode_followed, difficulty_appropriate, no_invented_skills, evidence_supported, no_false_missing_concepts, context_retained, consistent_evaluation}, diagnostics}` |

## Responsibilities that moved to TypeScript

DB lookups the old Python code did itself now happen in `server/`: resolving the active or overridden prompt version, loading question-bank rows, resume claims, a bank item's `expected_points`, and the registered ASR model config. Readiness scoring, the preparation-plan builder and dashboard aggregation are pure TypeScript over Drizzle queries.
