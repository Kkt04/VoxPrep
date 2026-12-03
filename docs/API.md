# VoxPrep AI — API Reference

Base URL: `http://localhost:8000` (configurable via `NEXT_PUBLIC_API_URL` on the frontend). Interactive OpenAPI docs: `/docs`.

## Conventions

- **Auth:** `Authorization: Bearer <JWT>` from `POST /api/auth/login`. Missing or invalid token → `401`.
- **Roles:** `candidate` (default on registration), `reviewer`, `admin`. Insufficient role → `403`. Roles change only via admin endpoints.
- **Ownership:** candidate resources (profiles, resumes, claims, JDs, plans, interviews, notes, bookmarks, audio) are filtered by owner server-side. Another user's resource returns `404`, so its existence isn't revealed. Reviewers and admins can read interviews for review; reviewers cannot review their own.
- **Validation:** Pydantic models → `422` on invalid input. Uploads are type- and size-checked (`MAX_UPLOAD_MB`); corrupt audio → `422`; duplicate dataset audio (SHA-256) → `409`.
- **Duplicates:** answering an already-answered turn → `409`; rating the same blind-eval sample twice → `409`.
- **Rate limits:** `POST /api/auth/login` (failed attempts per IP+email) and `POST /api/auth/register` (per IP) → `429` with `Retry-After`.
- **Pagination:** list endpoints accept `page` / `page_size` and return `{items, total, page, page_size}`.

## Key payloads

**Create interview** `POST /api/interviews`
```json
{"target_role": "Backend Developer", "difficulty": "intermediate", "question_count": 4,
 "modes": [{"mode": "technical", "count": 2, "duration_minutes": 15},
           {"mode": "project_deep_dive", "count": 1, "duration_minutes": 10},
           {"mode": "hr", "count": 1, "duration_minutes": 5}],
 "interviewer_persona": "skeptical_senior", "interview_language": "English",
 "planned_duration_minutes": 30, "resume_id": 1, "job_description_id": 2, "selected_claim_ids": [5]}
```

**Answer a turn** `POST /api/interviews/{id}/turns/{turn_id}/answer` (multipart): `audio` (wav/flac/mp3, optional), `answer_text`, `transcript_text`, `reference_transcript` (human-verified, enables WER/CER), `asr_provider` (`faster_whisper` | `vosk`), `generate_followup`.
The returned turn has `rubric_scores` (8 dimensions, 0–10), `technical_score` / `communication_score` (0–100, computed independently), `correct_concepts`, `missing_concepts`, `incorrect_statements`, `transcript_evidence`, `explanation_gap`, `suggested_answer`, `evaluation_mode` (`groq` | `heuristic_fallback`), `prompt_version`, `model_identifier`, speech metrics and `audio_analysis`.

**Assessment** `PUT /api/workspace/assessment/progress` and `POST /api/workspace/assessment/submit`: `{"current_step": n, "responses": {target_role, experience_level, education, preferred_interview_language, target_companies[], goals, skills[], preferred_technologies[], confidence_ratings{topic: 1–5}, confidence_areas[], struggle_areas[], quiz_answers{question_id: option_id}}}`.

**Interviewer QA** `POST /api/ml-lab/qa-tests/run`: `{prompt_version_id?, target_role?, resume_text?, jd_text?, sample_answer?}`. It runs real question generation plus two identical evaluations and returns checks: `valid_schema`, `no_duplicates`, `resume_relevant`, `jd_relevant`, `mode_followed`, `difficulty_appropriate`, `no_invented_skills`, `evidence_supported`, `no_false_missing_concepts`, `context_retained`, `consistent_evaluation`.

**Blind evaluation**: `GET /api/experiments/{id}/blind-eval` returns anonymized A/B pairs without the model mapping. `POST` with `{sample_id, preferred_choice: A|B|tie|neither, correctness_a/b, intelligibility_a/b, missing_words_note, comment}`. The server derives the mapping and reveals it only in the response.

## Endpoints (generated from the OpenAPI schema)

Tag `core` covers auth, datasets, samples, models, experiments, regression, annotations and speech utilities.

### admin_qa

| Method | Path | Summary |
|---|---|---|
| GET | `/api/admin/analytics` | Platform Analytics |
| GET | `/api/admin/interviews` | List Interviews For Review |
| GET | `/api/admin/settings` | Get Admin Settings |
| PUT | `/api/admin/settings` | Update Admin Settings |
| GET | `/api/admin/users` | List Users |
| PATCH | `/api/admin/users/{user_id}` | Update User |
| GET | `/api/qa/assignments` | List Qa Assignments |
| POST | `/api/qa/assignments` | Create Qa Assignment |
| PATCH | `/api/qa/assignments/{qa_id}` | Update Qa Assignment |

### core

| Method | Path | Summary |
|---|---|---|
| GET | `/api/admin/audit-logs` | Audit Logs |
| PATCH | `/api/admin/users/{user_id}/role` | Set Role |
| GET | `/api/annotations` | List All Annotations |
| POST | `/api/annotations` | Create Annotation |
| GET | `/api/annotations/agreement` | Cohen's kappa on the first label each author gave per sample (samples labelled by both). |
| PATCH | `/api/annotations/{aid}/review` | Review Annotation |
| GET | `/api/auth/demo-accounts` | Return local development demo credentials ONLY when APP_ENV is non-prod and ENABLE_DEMO_AUTH=1. |
| POST | `/api/auth/login` | Login |
| POST | `/api/auth/logout` | Logout |
| GET | `/api/auth/me` | Me |
| POST | `/api/auth/register` | Register |
| GET | `/api/datasets` | List Datasets |
| POST | `/api/datasets` | Create Dataset |
| DELETE | `/api/datasets/{dataset_id}` | Delete Dataset |
| GET | `/api/datasets/{dataset_id}/export.csv` | Export Csv |
| GET | `/api/datasets/{dataset_id}/samples` | List Samples |
| POST | `/api/datasets/{dataset_id}/samples` | Upload Sample |
| GET | `/api/experiments` | List Experiments |
| POST | `/api/experiments` | Create Experiment |
| GET | `/api/experiments/{eid}/results` | Experiment Results |
| POST | `/api/experiments/{eid}/run` | Run Experiment |
| POST | `/api/interview/questions` | Interview Questions |
| GET | `/api/models` | List Models |
| POST | `/api/models` | Register Model |
| GET | `/api/models/performance` | Model Performance History |
| POST | `/api/models/{model_id}/versions` | Add Version |
| GET | `/api/regression` | List Regression Reports |
| POST | `/api/regression` | Regression |
| GET | `/api/samples/{sample_id}/analysis` | Sample Analysis |
| GET | `/api/samples/{sample_id}/annotations` | List Annotations |
| GET | `/api/samples/{sample_id}/audio` | Sample Audio |
| GET | `/api/samples/{sample_id}/waveform` | Sample Waveform |
| POST | `/api/speech/transcribe` | Transcribe a dataset sample or uploaded audio using a configured ASR provider and compute speech analytics. |
| GET | `/health` | Health |

### interviews

| Method | Path | Summary |
|---|---|---|
| GET | `/api/interviews` | List Interviews |
| POST | `/api/interviews` | Create Interview |
| GET | `/api/interviews/compare` | Compare Interviews |
| GET | `/api/interviews/question-history` | Question Attempt History |
| DELETE | `/api/interviews/{session_id}` | Delete Interview |
| GET | `/api/interviews/{session_id}` | Get Interview |
| POST | `/api/interviews/{session_id}/bookmarks` | Upsert Bookmark |
| DELETE | `/api/interviews/{session_id}/bookmarks/{turn_id}` | Delete Bookmark |
| POST | `/api/interviews/{session_id}/complete` | Complete Interview |
| POST | `/api/interviews/{session_id}/notes` | Add Note |
| DELETE | `/api/interviews/{session_id}/notes/{note_id}` | Delete Note |
| GET | `/api/interviews/{session_id}/report` | Get Interview Report |
| POST | `/api/interviews/{session_id}/turns/{turn_id}/answer` | Submit Turn Answer |
| GET | `/api/interviews/{session_id}/turns/{turn_id}/audio` | Stream Turn Audio |
| PATCH | `/api/interviews/{session_id}/turns/{turn_id}/review` | Reviewer Grade Turn |

### ml_lab_qa

| Method | Path | Summary |
|---|---|---|
| GET | `/api/experiments/{eid}/blind-eval` | Get Blind Eval Items |
| POST | `/api/experiments/{eid}/blind-eval` | Submit Blind Eval |
| GET | `/api/ml-lab/prompts` | List Prompts |
| POST | `/api/ml-lab/prompts` | Create Prompt Version |
| PATCH | `/api/ml-lab/prompts/{prompt_id}/activate` | Activate Prompt Version |
| GET | `/api/ml-lab/qa-tests` | List Interviewer Qa Tests |
| POST | `/api/ml-lab/qa-tests/run` | Execute live quality checks against the question-generation and answer-evaluation pipelines. |

### workspace

| Method | Path | Summary |
|---|---|---|
| GET | `/api/workspace/assessment` | Get Assessment State |
| PUT | `/api/workspace/assessment/progress` | Save Assessment Progress |
| GET | `/api/workspace/assessment/questions` | Get Assessment Questions |
| POST | `/api/workspace/assessment/submit` | Submit Assessment |
| GET | `/api/workspace/claims` | List Resume Claims |
| PATCH | `/api/workspace/claims/{claim_id}` | Update Resume Claim |
| GET | `/api/workspace/dashboard` | Get Dashboard |
| GET | `/api/workspace/job-descriptions` | List Jds |
| POST | `/api/workspace/job-descriptions` | Create And Analyze Jd |
| DELETE | `/api/workspace/job-descriptions/{jd_id}` | Delete Jd |
| POST | `/api/workspace/job-descriptions/{jd_id}/analyze` | Reanalyze Jd |
| GET | `/api/workspace/plan` | Get Preparation Plan |
| POST | `/api/workspace/plan/generate` | Generate Preparation Plan |
| PATCH | `/api/workspace/plan/tasks/{task_id}` | Update Preparation Task |
| GET | `/api/workspace/profile` | Get Profile |
| PUT | `/api/workspace/profile` | Upsert Profile |
| GET | `/api/workspace/progress` | Get Progress |
| GET | `/api/workspace/question-bank` | List Question Bank |
| POST | `/api/workspace/question-bank` | Add Question Bank Item |
| GET | `/api/workspace/resumes` | List Resumes |
| POST | `/api/workspace/resumes` | Upload Resume |
| DELETE | `/api/workspace/resumes/{resume_id}` | Delete Resume |
| GET | `/api/workspace/resumes/{resume_id}/download` | Download Resume |
