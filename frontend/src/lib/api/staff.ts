import { apiFetchBlob, apiRequest } from "./client";

export const REVIEW_STATUSES = ["not_reviewed", "in_review", "needs_practice", "ready", "shortlisted", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_LABELS: Record<ReviewStatus, string> = {
  not_reviewed: "Not reviewed",
  in_review: "In review",
  needs_practice: "Needs practice",
  ready: "Interview ready",
  shortlisted: "Shortlisted",
  rejected: "Not progressing",
};

export interface ScorePoint {
  date: string;
  kind: "mock_interview" | "video_interview" | "practice";
  id: number;
  label: string;
  overall: number | null;
  technical: number | null;
  communication: number | null;
  problem_solving: number | null;
}
export interface Performance {
  totals: {
    mock_interviews: number;
    mock_interviews_completed: number;
    video_interviews: number;
    video_interviews_completed: number;
    interviews_in_progress: number;
    practice_attempts: number;
    questions_practised: number;
    questions_answered_in_interviews: number;
  };
  averages: { overall: number | null; technical: number | null; communication: number | null; problem_solving: number | null; practice_overall: number | null };
  latest: ScorePoint | null;
  trend: { status: "insufficient_history" | "improving" | "declining" | "steady"; message: string; delta: number | null };
  strongest_topic: TopicScore | null;
  weakest_topic: TopicScore | null;
  topics: TopicScore[];
  practice_by_difficulty: Array<{ difficulty: string; attempts: number; avg_score: number }>;
  interview_series: ScorePoint[];
  practice_series: ScorePoint[];
  last_activity_at: string | null;
}
export interface TopicScore {
  topic: string;
  samples: number;
  avg_score: number;
  sources: string[];
}

export interface CandidateRow {
  id: number;
  name: string;
  email: string;
  is_active: boolean;
  joined_at: string | null;
  target_role: string;
  headline: string;
  skills: string[];
  profile_completion: number;
  cv: { id: number; filename: string; uploaded_at: string | null } | null;
  interviews: number;
  completed_interviews: number;
  practice_attempts: number;
  latest_score: number | null;
  avg_score: number | null;
  last_active_at: string | null;
  review_status: ReviewStatus;
  reviewers: Array<{ id: number; name: string }>;
}

export interface CandidateProfile {
  candidate: { id: number; name: string; email: string; is_active: boolean; joined_at: string | null };
  profile: {
    headline: string;
    target_role: string;
    experience_level: string;
    years_experience: number;
    education: string;
    location: string;
    bio: string;
    goals: string;
    skills: string[];
    preferred_topics: string[];
    target_companies: string[];
    github_url: string;
    linkedin_url: string;
    completion: number;
  };
  cv: null | {
    id: number;
    filename: string;
    mime_type: string;
    file_size: number;
    uploaded_at: string | null;
    previewable: boolean;
    can_download: boolean;
    summary: string;
    extracted: { skills: string[]; projects: string[]; experience: string[]; education: string[]; achievements: string[] };
    claims: Array<{ id: number; claim_type: string; title: string; claim_text: string; technologies: string[]; practiced_count: number; verified_explained: boolean }>;
  };
  cv_history: Array<{ id: number; filename: string; uploaded_at: string | null; is_active: boolean }>;
  insights: { note: string; cv_skills_without_interview_evidence: string[]; weak_topics: string[]; self_reported_not_in_cv: string[] };
  review: { status: ReviewStatus; updated_at: string | null; updated_by: string | null };
  reviewers: Array<{ assignment_id: number; id: number; name: string; email: string; assigned_at: string | null }>;
  performance: Performance;
  permissions: { can_assign: boolean; can_download_cv: boolean };
}

export interface InterviewRow {
  kind: "mock_interview" | "video_interview";
  id: number;
  candidate_id: number;
  candidate_name: string;
  title: string;
  target_role: string;
  interview_type: string;
  difficulty: string;
  status: string;
  started_at: string | null;
  completed_at: string | null;
  duration_min: number | null;
  overall_score: number | null;
  technical_score: number | null;
  communication_score: number | null;
  reviewer: string | null;
}

export interface Note {
  id: number;
  kind: "note" | "evaluation";
  body: string;
  ratings: Record<string, number>;
  author_id: number;
  author_name: string;
  author_role: string;
  created_at: string;
  can_delete: boolean;
}

export interface Overview {
  scope: "all" | "assigned";
  candidates: number;
  interviews: { total: number; completed: number; in_progress: number; mock: number; video: number };
  avg_score: number | null;
  review_status_counts: Record<ReviewStatus, number>;
  needs_review: Array<{ id: number; name: string; target_role: string; latest_score: number | null; review_status: ReviewStatus; completed_interviews: number }>;
  recent_interviews: Array<{ kind: InterviewRow["kind"]; id: number; candidate_id: number; candidate_name: string; title: string; status: string; score: number | null; at: string | null }>;
  system_activity: Array<{ id: number; action: string; label: string; user_name: string | null; resource: string; at: string }>;
}

export interface Reports {
  filters: { from: string | null; to: string | null; role: string | null };
  candidates: number;
  sessions: number;
  completion_rate: number | null;
  averages: { overall: number | null; technical: number | null; communication: number | null };
  weekly: Array<{ week: string; started: number; completed: number; avg_score: number | null }>;
  by_type: Array<{ kind: InterviewRow["kind"]; sessions: number; completed: number; avg_score: number | null }>;
  topics: Array<{ key: string; samples: number; avg_score: number }>;
  difficulty: Array<{ key: string; samples: number; avg_score: number }>;
  transcription: { answers_with_reference: number; mean_wer: number | null; note: string };
  practice_attempts: number;
}

export interface SystemStatus {
  ai_service: { reachable: boolean; error: string; url_configured: boolean; token_configured: boolean };
  llm: { provider: string; configured: boolean; model: string; fallback: string };
  asr: { providers: Record<string, boolean>; live_preference: string };
  tts: { configured: boolean; fallback: string };
  storage: { max_upload_mb: number; live_recording_retention_days: number };
  question_bank_size: number;
}

export interface Assignment {
  id: number;
  reviewer_id: number;
  reviewer_name: string;
  reviewer_email: string;
  candidate_id: number;
  candidate_name: string;
  candidate_email: string;
  created_at: string;
}

const qs = (p: object) => {
  const s = new URLSearchParams();
  Object.entries(p).forEach(([k, v]) => v !== undefined && v !== "" && v !== null && s.set(k, String(v)));
  return s.toString();
};

export const staffApi = {
  overview: () => apiRequest<Overview>("/api/staff/overview"),
  candidates: (p: { q?: string; skill?: string; role?: string; performance?: string; review_status?: string; sort?: string } = {}) =>
    apiRequest<{ items: CandidateRow[]; total: number; facets: { skills: string[]; roles: string[] }; scope: "all" | "assigned" }>(`/api/staff/candidates?${qs(p)}`),
  candidate: (id: number) => apiRequest<CandidateProfile>(`/api/staff/candidates/${id}`),
  cvFile: (cid: number, rid: number) => apiFetchBlob(`/api/staff/candidates/${cid}/resumes/${rid}/file`),
  cvDownload: (cid: number, rid: number) => apiFetchBlob(`/api/staff/candidates/${cid}/resumes/${rid}/file?download=1`),
  interviewsOf: (cid: number) => apiRequest<{ items: InterviewRow[] }>(`/api/staff/candidates/${cid}/interviews`),
  practiceOf: (cid: number) =>
    apiRequest<{
      items: Array<{ id: number; question_id: number; question_text: string; topic: string; difficulty: string; answer_text: string; overall_score: number; correct_concepts: string[]; missing_concepts: string[]; feedback: string; evaluation_mode: string; created_at: string }>;
    }>(`/api/staff/candidates/${cid}/practice`),
  activity: (cid: number) => apiRequest<{ items: Array<{ id: number; action: string; label: string; resource: string; at: string }> }>(`/api/staff/candidates/${cid}/activity`),
  activityLogs: (p: { user_q?: string; role?: string; action?: string; from?: string; to?: string; limit?: number; offset?: number } = {}) =>
    apiRequest<{
      scope: "all" | "assigned";
      total: number;
      items: Array<{
        id: number;
        user_id: number | null;
        user_name: string | null;
        user_email: string | null;
        user_role: string;
        action: string;
        label: string;
        resource: string;
        resource_type: string;
        resource_id: string;
        detail: string;
        metadata: Record<string, unknown>;
        at: string;
      }>;
    }>(`/api/staff/activity-logs?${qs(p)}`),
  notes: (cid: number) => apiRequest<{ items: Note[] }>(`/api/staff/candidates/${cid}/notes`),
  addNote: (cid: number, n: { kind: Note["kind"]; body: string; ratings?: Record<string, number> }) =>
    apiRequest<Note>(`/api/staff/candidates/${cid}/notes`, { method: "POST", body: JSON.stringify(n) }),
  deleteNote: (id: number) => apiRequest<{ deleted: boolean }>(`/api/staff/notes/${id}`, { method: "DELETE" }),
  setReviewStatus: (cid: number, status: ReviewStatus) =>
    apiRequest<{ status: ReviewStatus; updated_by: string; updated_at: string }>(`/api/staff/candidates/${cid}/review-status`, { method: "PUT", body: JSON.stringify({ status }) }),
  interviews: (p: { type?: string; status?: string; q?: string } = {}) => apiRequest<{ items: InterviewRow[]; total: number }>(`/api/staff/interviews?${qs(p)}`),
  videoReport: (id: number) => apiRequest<{ session: Record<string, unknown>; report: Record<string, unknown>; transcript: Array<Record<string, unknown>> }>(`/api/staff/video-interviews/${id}/report`),
  reports: (p: { from?: string; to?: string; role?: string } = {}) => apiRequest<Reports>(`/api/staff/reports?${qs(p)}`),
  reportsCsv: (p: { from?: string; to?: string; role?: string } = {}) => apiFetchBlob(`/api/staff/reports?${qs({ ...p, format: "csv" })}`),
  assignments: () => apiRequest<{ items: Assignment[]; reviewers: Array<{ id: number; name: string; email: string; is_active: boolean }> }>("/api/staff/assignments"),
  assign: (reviewer_id: number, candidate_id: number) => apiRequest<{ id: number }>("/api/staff/assignments", { method: "POST", body: JSON.stringify({ reviewer_id, candidate_id }) }),
  unassign: (id: number) => apiRequest<{ deleted: boolean }>(`/api/staff/assignments/${id}`, { method: "DELETE" }),
  system: () => apiRequest<SystemStatus>("/api/staff/system"),
  myPerformance: () => apiRequest<Performance>("/api/workspace/performance"),
};

/** Save a blob through a temporary link (used for CSV export and admin CV download). */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
