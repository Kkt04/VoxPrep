export type UserRole = "candidate" | "reviewer" | "admin";

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: UserRole;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  role: UserRole;
}

export interface CandidateProfile {
  user_id: number;
  name: string;
  email: string;
  headline: string;
  target_role: string;
  experience_level: "entry" | "intermediate" | "senior" | "staff";
  years_experience: number;
  education: string;
  location: string;
  bio: string;
  skills: string[];
  preferred_topics: string[];
  preferred_languages: string[];
  target_companies: string[];
  goals: string;
  readiness_completed: boolean;
  github_url: string;
  linkedin_url: string;
  resume_details?: Record<string, unknown>;
  updated_at: string | null;
}

export interface ResumeClaim {
  id: number;
  resume_id: number;
  claim_type: string;
  title: string;
  claim_text: string;
  technologies: string[];
  quantified_impact: string;
  practiced_count: number;
  verified_explained: boolean;
}

export interface ResumeDocument {
  id: number;
  filename: string;
  file_size: number;
  mime_type: string;
  parsed_skills: string[];
  parsed_projects: string[];
  parsed_experience: string[];
  parsed_education: string[];
  parsed_achievements: string[];
  claims: ResumeClaim[];
  summary: string;
  parsed_profile?: ResumeProfileSuggestion;
  extracted_text: string;
  is_active: boolean;
  created_at: string;
}

export interface JobDescription {
  id: number;
  title: string;
  company: string;
  raw_text: string;
  extracted_skills: string[];
  key_requirements: string[];
  matched_skills: string[];
  missing_skills: string[];
  match_score: number | null;
  analysis_summary: string;
  analysis_mode: string;
  parsed_details?: JobDescriptionDetails;
  source_type?: "text" | "file" | string;
  source_filename?: string;
  created_at: string;
}

export interface JobDescriptionDetails {
  title?: string;
  company?: string;
  required_skills?: string[];
  preferred_skills?: string[];
  experience_required?: string;
  responsibilities?: string[];
  tools?: string[];
  competencies?: string[];
  qualifications?: string[];
  keywords?: string[];
  role_expectations?: string;
  seniority?: string;
  extraction_mode?: string;
}

/** Profile fields extracted from a resume. Empty when the resume does not state them. */
export interface ResumeProfileSuggestion {
  full_name?: string;
  email?: string;
  phone?: string;
  location?: string;
  headline?: string;
  summary?: string;
  education?: string;
  university?: string;
  graduation_year?: number | null;
  years_experience?: number | null;
  linkedin_url?: string;
  github_url?: string;
  programming_languages?: string[];
  frameworks?: string[];
  skills?: string[];
  spoken_languages?: string[];
  experience?: string[];
  internships?: string[];
  projects?: string[];
  certifications?: string[];
  achievements?: string[];
  interests?: string[];
  extraction_mode?: string;
}

export interface ReadinessProfile {
  id: number;
  assessment_id: number;
  self_reported_skills: string[];
  confidence_map: Record<string, number>;
  objective_quiz_score: number;
  strongest_areas: string[];
  knowledge_gaps: string[];
  communication_strengths: string[];
  improvement_areas: string[];
  recommended_difficulty: string;
  suggested_modes: string[];
  recommended_topics: string[];
  updated_at: string | null;
}

export interface PreparationTask {
  id: number;
  day_number: number;
  topic: string;
  objective: string;
  recommended_questions: string[];
  status: "pending" | "completed" | "skipped" | "needs_practice";
  due_date: string;
  completed_at: string | null;
  notes: string;
}

export interface PreparationPlan {
  id: number;
  title: string;
  goal_summary: string;
  duration_days: number;
  generated_from: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
  completed_tasks: number;
  total_tasks: number;
  progress_pct: number;
  tasks: PreparationTask[];
}

export interface QuestionBankItem {
  id: number;
  topic: string;
  difficulty: "easy" | "intermediate" | "hard";
  category: string;
  question_text: string;
  expected_points: string[];
  tags: string[];
  source: string;
}

export interface DashboardData {
  candidate: {
    id: number;
    name: string;
    email: string;
    role: UserRole;
    target_role: string;
    headline: string;
    profile_completed: boolean;
    readiness_completed: boolean;
    has_resume: boolean;
    has_jd: boolean;
    active_resume_name: string | null;
    latest_jd_title: string | null;
    claims_count: number;
  };
  readiness: {
    completed: boolean;
    objective_quiz_score: number | null;
    recommended_difficulty: string | null;
    knowledge_gaps: string[];
    suggested_modes: string[];
  };
  preparation_plan: {
    id: number;
    title: string;
    total_tasks: number;
    completed_tasks: number;
    progress_pct: number;
    next_task: {
      id: number;
      day_number: number;
      topic: string;
      objective: string;
      due_date: string;
      status: string;
    } | null;
  } | null;
  overview: {
    total_interviews: number;
    completed_interviews: number;
    total_practice_hours: number;
    avg_overall_score: number | null;
    avg_technical_score: number | null;
    avg_communication_score: number | null;
    questions_answered: number;
    improvement_vs_previous: number | null;
  };
  trends: {
    score_trend: Array<{
      session_id: number;
      date: string;
      label: string;
      overall_score: number;
      technical_score: number;
      communication_score: number;
    }>;
    topic_performance: Array<{
      topic: string;
      avg_score: number;
      attempts: number;
    }>;
    activity_over_time: Array<{
      date: string;
      interviews: number;
      questions: number;
    }>;
    speech_trends: Array<{
      session_id: number;
      date: string;
      label: string;
      avg_wpm: number | null;
      filler_count: number;
      avg_pause_s: number | null;
    }>;
  };
  recent_sessions: InterviewSessionSummary[];
  skill_gaps: {
    strongest_skills: Array<{ topic: string; avg_score: number; attempts: number }>;
    weakest_skills: Array<{ topic: string; avg_score: number; attempts: number }>;
    frequent_missing_concepts: Array<{ concept: string; count: number }>;
    jd_missing_skills: string[];
    recommended_topics: string[];
    recommended_questions: Array<{ id: number; topic: string; difficulty: string; question: string }>;
    suggested_next_session: {
      target_role: string;
      focus_topic: string;
      difficulty: string;
      reason: string;
    } | null;
  };
  speech_snapshot: {
    avg_speaking_rate_wpm: number | null;
    total_filler_words: number;
    avg_pause_s: number | null;
    audio_quality_status: string;
    transcription_accuracy_pct: number | null;
    avg_wer: number | null;
    has_verified_reference: boolean;
  };
  recent_activity: Array<{
    id: number;
    action: string;
    label: string;
    resource: string;
    detail: string;
    at: string;
  }>;
}

export interface InterviewModeSpec {
  mode: string;
  count: number;
  duration_minutes: number;
}

export interface InterviewSessionSummary {
  id: number;
  user_id?: number;
  title: string;
  target_role: string;
  difficulty: string;
  status: string;
  modes?: InterviewModeSpec[];
  interviewer_persona?: string;
  interview_language?: string;
  planned_duration_minutes?: number;
  rubric_version?: string;
  prompt_version?: string;
  started_at: string;
  completed_at: string | null;
  duration_s: number;
  overall_score: number | null;
  technical_score: number | null;
  communication_score: number | null;
  has_recording: boolean;
  question_count: number;
  answered_count?: number;
  evaluation_mode?: string;
  report_summary?: string;
  strengths?: string[];
  improvements?: string[];
  recommended_topics?: string[];
  skill_scores?: Record<string, number>;
}

export interface AudioAnalysisResult {
  metrics: {
    duration_s: number;
    sample_rate: number;
    channels: number;
    rms_dbfs: number;
    peak: number;
    zero_crossing_rate: number;
    spectral_centroid_hz: number;
    spectral_rolloff_hz: number;
    snr_db_heuristic: number | null;
    speech_duration_s: number;
    speech_ratio: number;
    vad_threshold_db: number;
    vad_type: string;
  };
  segments: Array<{ kind: "speech" | "silence"; start_s: number; end_s: number }>;
  issues: Array<{ type: string; severity: string; start_s: number; end_s: number; description: string }>;
  note: string;
}

export interface InterviewTurn {
  id: number;
  session_id: number;
  turn_index: number;
  is_followup: boolean;
  parent_turn_id: number | null;
  interview_mode: string;
  question_text: string;
  topic: string;
  difficulty: string;
  grounded_in: string;
  expected_concepts: string[];
  answer_text: string;
  has_audio: boolean;
  audio_filename: string | null;
  audio_duration_s: number | null;
  transcript_text: string;
  reference_transcript: string | null;
  asr_provider: string;
  wer: number | null;
  cer: number | null;
  speaking_rate_wpm: number | null;
  speech_duration_s: number | null;
  silence_duration_s: number | null;
  filler_count: number;
  filler_words: Record<string, number>;
  repeated_phrases: Record<string, number>;
  avg_pause_s: number | null;
  audio_quality_status: string;
  audio_analysis: AudioAnalysisResult | Record<string, never>;
  word_timestamps: Array<{ word: string; start_s: number; end_s: number; alignment: string }>;
  waveform_peaks: number[];
  technical_score: number | null;
  communication_score: number | null;
  overall_score: number | null;
  rubric_scores: Record<string, number>;
  correct_concepts: string[];
  missing_concepts: string[];
  incorrect_statements: string[];
  explanation_gap: string;
  transcript_evidence: string[];
  suggested_answer: string;
  feedback: string;
  prompt_version: string;
  model_identifier: string;
  evaluation_mode: string;
  /** pending | evaluated | failed (saved, judge unavailable: retry) | needs_answer (no transcript captured) */
  evaluation_status?: "pending" | "evaluated" | "failed" | "needs_answer";
  evaluation_error?: string;
  evaluation_details?: EvaluationDetails;
  evaluated_at?: string | null;
  human_review_score: number | null;
  human_review_comment: string;
  bookmarked: boolean;
  needs_revision: boolean;
  notes: Array<{ id: number; timestamp_s: number; note_text: string; created_at: string }>;
  created_at: string;
  answered_at: string | null;
}

export interface InterviewSessionDetail extends InterviewSessionSummary {
  turns: InterviewTurn[];
}

export interface DatasetItem {
  id: number;
  name: string;
  version: number;
}

export interface DatasetSampleItem {
  id: number;
  filename: string;
  duration_s: number;
  sample_rate: number;
  channels: number;
  file_size: number;
  language: string;
  condition: string;
  has_reference: boolean;
}

export interface AnnotationItem {
  id: number;
  sample_id: number;
  sample_filename?: string;
  dataset_id?: number | null;
  author_id: number;
  author_name?: string;
  label: string;
  start_s: number;
  end_s: number;
  comment: string;
  status: "pending" | "approved" | "rejected";
  created_at?: string;
}

export interface ModelRecordItem {
  id: number;
  name: string;
  provider: string;
  versions: Array<{
    id: number;
    version: string;
    is_baseline: boolean;
    enabled: boolean;
  }>;
}

export interface ExperimentItem {
  id: number;
  dataset_id: number;
  dataset_name: string;
  dataset_version: number;
  model_a_version_id: number;
  model_b_version_id: number | null;
  status: string;
  config: Record<string, unknown>;
  summary: Record<
    string,
    { n: number; failures: number; mean_wer: number | null; mean_cer: number | null; mean_latency_ms: number }
  >;
  created_at: string;
}

export interface QAAssignmentItem {
  id: number;
  title: string;
  dataset_id: number;
  dataset_name: string;
  assignee_id: number;
  assignee_name: string;
  assignee_email: string;
  status: "open" | "in_review" | "completed";
  priority: "low" | "medium" | "high";
  due_date: string | null;
  notes: string;
  created_at: string;
}

/** LLM-judge output for one answer (see ai-service app/services/evaluation/judge.py). */
export interface EvaluationDetails {
  judge_version?: string;
  rubric_profile?: "technical" | "behavioral";
  weights?: Record<string, number>;
  criteria?: Record<string, { score: number; reason: string }>;
  verdict?: string;
  strengths?: string[];
  improvements?: string[];
  meets_expected_concepts?: boolean;
  confidence?: number;
  provider?: string;
  model?: string;
  is_followup?: boolean;
}
