/** Typed client for /api/live-interviews (served by the TypeScript API in server/). */
import { apiFetchBlob, apiRequest } from "./client";

export type LiveStatus = "ready" | "active" | "paused" | "closing" | "completed";
export type InterviewType = "hr" | "technical" | "behavioral" | "project" | "mixed";
export type LiveDifficulty = "beginner" | "intermediate" | "advanced";
export type InterviewerAction = "follow_up" | "next_topic" | "close" | "repeat" | "clarify";

export interface LiveCapabilities {
  ai_service: "ok" | "unreachable";
  llm: "groq" | "heuristic";
  asr: "groq_whisper" | "faster_whisper" | "browser";
  tts: "server" | "browser";
  retention_days: number;
}

export interface LiveTopicPublic {
  title: string;
  kind: string;
  grounded_in: string;
  source: string;
}

export interface LiveMessage {
  id: number;
  seq: number;
  role: "interviewer" | "candidate";
  /** interviewer: greeting | question | followup | clarify | repeat | closing; candidate: answer | skip | meta | empty */
  kind: string;
  text: string;
  topic_index: number;
  transcript_source: string | null;
  has_audio: boolean;
  audio_duration_s: number | null;
  created_at: string;
  analysis?: Record<string, unknown> | null;
  delivery?: Record<string, unknown>;
}

export interface LiveSession {
  id: number;
  title: string;
  status: LiveStatus;
  target_role: string;
  interview_type: InterviewType;
  difficulty: LiveDifficulty;
  duration_minutes: number;
  resume_id: number | null;
  focus_skills: string[];
  areas_of_interest: string[];
  record_audio: boolean;
  consent_at: string | null;
  engine_mode: string;
  engine_note: string;
  topics: LiveTopicPublic[];
  progress: { current_topic_index: number; total_topics: number };
  context_summary: {
    resume_filename?: string | null;
    skills?: string[];
    projects?: number;
    experience?: number;
    claims?: number;
    has_goals?: boolean;
    weak_topics?: string[];
    previous_avg_score?: number | null;
    job_description_id?: number | null;
    job_title?: string | null;
    job_gaps?: string[];
  };
  started_at: string | null;
  paused_at: string | null;
  ended_at: string | null;
  elapsed_s: number;
  overall_score: number | null;
  has_report: boolean;
  recordings_expire_at: string | null;
  recordings_deleted_at: string | null;
  created_at: string;
  messages?: LiveMessage[];
}

export interface RespondResult {
  candidate_message: LiveMessage;
  interviewer_message: LiveMessage;
  action: InterviewerAction;
  status: LiveStatus;
  progress: { current_topic_index: number; total_topics: number };
  elapsed_s: number;
  transcript: string;
  transcript_source: string | null;
  note: string | null;
}

export interface QuestionFeedback {
  index: number;
  question: string;
  topic: string;
  kind: string;
  answer_excerpt: string;
  score: number | null;
  feedback: string;
  evidence: string[];
  missing: string[];
  covered: string[];
}

export interface LiveReport {
  overall_score: number | null;
  technical_score: number | null;
  communication_score: number | null;
  problem_solving_score: number | null;
  relevance_score: number | null;
  summary: string;
  strengths: string[];
  improvements: string[];
  missing_concepts: string[];
  follow_up_prep: string[];
  question_feedback: QuestionFeedback[];
  delivery: {
    avg_wpm: number | null;
    filler_per_min: number | null;
    filler_total: number;
    avg_answer_s: number | null;
    long_pauses: number;
    measured_answers: number;
    note: string;
  };
  mode: string;
  model_identifier?: string;
  answered: number;
  asked: number;
}

export interface CreateLivePayload {
  target_role: string;
  interview_type: InterviewType;
  difficulty: LiveDifficulty;
  duration_minutes: number;
  resume_id: number | null;
  job_description_id?: number | null;
  focus_skills: string[];
  areas_of_interest: string[];
  record_audio: boolean;
  recording_consent: boolean;
}

const base = "/api/live-interviews";

export const liveInterviewApi = {
  capabilities: () => apiRequest<LiveCapabilities>(`${base}/capabilities`),
  context: (resumeId?: number | null) =>
    apiRequest<{
      resume_id: number | null;
      target_role: string;
      skills: string[];
      interests: string[];
      goals: string;
      summary: LiveSession["context_summary"];
    }>(`${base}/context${resumeId ? `?resume_id=${resumeId}` : ""}`),
  list: () => apiRequest<{ items: LiveSession[] }>(base),
  create: (payload: CreateLivePayload) =>
    apiRequest<LiveSession>(base, { method: "POST", body: JSON.stringify(payload), timeoutMs: 60_000 }),
  get: (id: number) => apiRequest<LiveSession>(`${base}/${id}`),
  start: (id: number) => apiRequest<LiveSession>(`${base}/${id}/start`, { method: "POST" }),
  pause: (id: number) => apiRequest<LiveSession>(`${base}/${id}/pause`, { method: "POST" }),
  resume: (id: number) => apiRequest<LiveSession>(`${base}/${id}/resume`, { method: "POST" }),
  respond: (
    id: number,
    p: { expectedSeq: number; audio?: Blob | null; clientTranscript: string; typed?: boolean; request?: "answer" | "skip" }
  ) => {
    const fd = new FormData();
    fd.append("expected_seq", String(p.expectedSeq));
    fd.append("client_transcript", p.clientTranscript);
    if (p.typed) fd.append("typed", "1");
    if (p.request) fd.append("request", p.request);
    if (p.audio) fd.append("audio", p.audio, "answer.wav");
    return apiRequest<RespondResult>(`${base}/${id}/respond`, { method: "POST", body: fd, timeoutMs: 75_000 });
  },
  end: (id: number) => apiRequest<{ session: LiveSession; report: LiveReport }>(`${base}/${id}/end`, { method: "POST", timeoutMs: 90_000 }),
  report: (id: number) =>
    apiRequest<{ session: LiveSession; report: LiveReport; transcript: LiveMessage[] }>(`${base}/${id}/report`),
  speech: (id: number, messageId: number, signal?: AbortSignal) =>
    apiFetchBlob(`${base}/${id}/messages/${messageId}/speech`, { method: "POST", signal }),
  answerAudio: (id: number, messageId: number) => apiFetchBlob(`${base}/${id}/messages/${messageId}/audio`),
  deleteRecordings: (id: number) => apiRequest<{ deleted: number }>(`${base}/${id}/recordings`, { method: "DELETE" }),
  remove: (id: number) => apiRequest<{ deleted: boolean }>(`${base}/${id}`, { method: "DELETE" }),
};

export const INTERVIEW_TYPE_LABELS: Record<InterviewType, string> = {
  hr: "HR",
  technical: "Technical",
  behavioral: "Behavioral",
  project: "Project-based",
  mixed: "Mixed",
};
