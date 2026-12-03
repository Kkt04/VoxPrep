# VoxPrep AI — Database Relationships

The schema is SQLAlchemy 2 models in `backend/app/models/entities.py`, managed by Alembic (`backend/alembic/versions/`):

1. `ad6f6ceec701_initial_schema`
2. `2de7fb14d7c0_product_enhancements`

A fresh `alembic upgrade head` was verified to match the models exactly (`compare_metadata` → 0 diffs). PostgreSQL is the target; SQLite is used for local development and tests.

```mermaid
erDiagram
    users ||--o| candidate_profiles : has
    users ||--o{ readiness_assessments : takes
    readiness_assessments ||--o| readiness_profiles : produces
    users ||--o{ preparation_plans : owns
    preparation_plans ||--o{ preparation_tasks : contains
    users ||--o{ resume_documents : uploads
    resume_documents ||--o{ resume_claims : yields
    users ||--o{ job_descriptions : analyzes
    users ||--o{ interview_sessions : runs
    resume_documents ||--o{ interview_sessions : grounds
    job_descriptions ||--o{ interview_sessions : grounds
    interview_sessions ||--o{ interview_turns : contains
    interview_turns ||--o{ interview_turns : "follow-up of"
    interview_turns ||--o{ interview_notes : annotated_by
    interview_turns ||--o| interview_bookmarks : bookmarked_by
    users ||--o{ datasets : owns
    datasets ||--o{ dataset_samples : contains
    models ||--o{ model_versions : versions
    datasets ||--o{ experiments : evaluated_in
    model_versions ||--o{ experiments : "model A / B"
    experiments ||--o{ experiment_results : produces
    dataset_samples ||--o{ experiment_results : scored
    experiments ||--o{ blind_evaluations : reviewed_in
    dataset_samples ||--o{ annotations : labelled
    model_versions ||--o{ regression_reports : "baseline / candidate"
    prompt_versions ||--o{ interviewer_qa_tests : tested_by
    datasets ||--o{ qa_assignments : assigned
    users ||--o{ audit_logs : acts
```

## Requested entities → tables

Each requested entity maps to an existing table or column, so no duplicate tables were created.

| Requested entity | Table / column | Notes |
|---|---|---|
| Users | `users` | role: candidate / reviewer / admin; PBKDF2 hash |
| CandidateProfiles | `candidate_profiles` | 1:1 with user |
| ReadinessAssessments, AssessmentResponses | `readiness_assessments` (`responses` JSON, `current_step`, `status`) | responses stored per assessment as JSON |
| ReadinessProfiles | `readiness_profiles` | self-reported `confidence_map` stored separately from `objective_quiz_score` |
| PreparationPlans / PreparationTasks | `preparation_plans`, `preparation_tasks` | one active plan per user; older plans archived (`is_active=false`) |
| Resumes / ResumeClaims | `resume_documents`, `resume_claims` | parsed sections, claims with `practiced_count`, `verified_explained` |
| JobDescriptions | `job_descriptions` | matched / missing skills, `analysis_mode` |
| InterviewSessions, InterviewModes | `interview_sessions` (`modes` JSON, persona, language, rubric/prompt version) | |
| InterviewQuestions, InterviewResponses, Transcriptions, AnswerEvaluations, SpeechMetrics, AudioQualityReports, AudioRecordings | `interview_turns` | one row per question: question, answer, audio path, transcript + reference, WER/CER, rubric scores, evidence, speech metrics, `audio_analysis` JSON, evaluation provenance (`evaluation_mode`, `prompt_version`, `model_identifier`, `answered_at`), human review |
| Bookmarks / InterviewNotes | `interview_bookmarks` (unique per user+turn), `interview_notes` | |
| Models / ModelVersions | `models`, `model_versions` (unique model+version) | `config` JSON, `is_baseline`, `enabled` |
| Datasets / DatasetSamples | `datasets` (`version` bumps on add), `dataset_samples` (unique dataset+SHA-256) | |
| Experiments / ExperimentResults | `experiments` (frozen `dataset_version`), `experiment_results` | per-sample hypothesis, WER, CER, latency, error |
| Annotations | `annotations` | reviewer approval status |
| ReviewerAssignments | `qa_assignments` | |
| PromptVersions | `prompt_versions` (unique name+version) | |
| InterviewerQATests | `interviewer_qa_tests` | input, output, checks, latency, failure reason |
| RegressionReports | `regression_reports` | |
| ActivityLogs / AuditLogs | `audit_logs` | the activity feed is derived from audit logs |
| (extra) | `blind_evaluations`, `question_bank`, `app_settings` | |

## Integrity & indexing

- Foreign keys on all ownership relations; indexes on `user_id`, `session_id`, `dataset_id`, `experiment_id` and lookup columns.
- Unique constraints: `uq_sample_hash`, `uq_model_version`, `uq_prompt_name_ver`, `uq_user_turn_bookmark`, `users.email`.
- Timestamps are timezone-aware UTC (`created_at`, `answered_at`, `completed_at`, …).
- Soft delete: `datasets.deleted_at`.
