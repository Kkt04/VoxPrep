import { apiRequest } from "./client";

export const QB_DIFFICULTIES = ["easy", "intermediate", "hard"] as const;
export const QB_CATEGORIES = [
  "technical",
  "behavioral",
  "system_design",
  "communication",
  "dsa",
  "project_deep_dive",
  "resume_based",
  "stress",
  "rapid_fire",
] as const;

export interface QuestionUsage {
  attempts: number;
  candidates: number;
  avg_score: number | null;
}
export interface MyPractice {
  attempts: number;
  best_score: number | null;
  latest_score: number | null;
  last_attempt_at: string | null;
}
export interface QuestionItem {
  id: number;
  topic: string;
  difficulty: string;
  category: string;
  question_text: string;
  tags: string[];
  source: string;
  archived: boolean;
  archived_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  /** true for candidates until they have answered once */
  concepts_hidden: boolean;
  expected_points: string[];
  expected_answer: string;
  concept_count: number;
  usage?: QuestionUsage;
  my_practice?: MyPractice;
}
export interface QuestionList {
  items: QuestionItem[];
  total: number;
  page: number;
  page_size: number;
  topics: string[];
  can_manage: boolean;
}
export interface PracticeAttempt {
  id: number;
  question_id: number;
  answer_text: string;
  source: "typed" | "audio";
  overall_score: number;
  technical_score: number;
  communication_score: number;
  rubric_scores: Record<string, number>;
  correct_concepts: string[];
  missing_concepts: string[];
  incorrect_statements: string[];
  feedback: string;
  suggested_answer: string;
  evaluation_mode: string;
  duration_s: number | null;
  created_at: string;
}
export interface AttemptResult {
  attempt: PracticeAttempt;
  question: QuestionItem;
  explanation_gap: string;
  asr_note: string;
}
export interface PracticeSummary {
  total_attempts: number;
  questions_attempted: number;
  avg_score: number | null;
  topics: Array<{ topic: string; attempts: number; avg_score: number }>;
  recent: Array<PracticeAttempt & { topic: string; question_text: string; difficulty: string }>;
}
export interface QuestionInput {
  topic: string;
  difficulty: string;
  category: string;
  question_text: string;
  expected_points: string[];
  expected_answer: string;
  tags: string[];
}

export interface ListParams {
  topic?: string;
  difficulty?: string;
  category?: string;
  q?: string;
  status?: "active" | "archived" | "all";
  practice?: "attempted" | "not_attempted";
  page?: number;
  page_size?: number;
}

const qs = (p: object) => {
  const s = new URLSearchParams();
  Object.entries(p).forEach(([k, v]) => v !== undefined && v !== "" && s.set(k, String(v)));
  return s.toString();
};

export const questionsApi = {
  list: (p: ListParams = {}) => apiRequest<QuestionList>(`/api/workspace/question-bank?${qs(p)}`),
  get: (id: number) => apiRequest<QuestionItem>(`/api/workspace/question-bank/${id}`),
  attempts: (id: number) => apiRequest<{ items: PracticeAttempt[] }>(`/api/workspace/question-bank/${id}/attempts`),
  summary: () => apiRequest<PracticeSummary>("/api/workspace/question-bank/practice/summary"),
  /** Typed answer, or spoken: pass the browser caption as clientTranscript and optionally the WAV. */
  submit: (id: number, a: { answerText?: string; clientTranscript?: string; audio?: Blob; durationS?: number }) => {
    const fd = new FormData();
    if (a.answerText) fd.set("answer_text", a.answerText);
    if (a.clientTranscript) fd.set("client_transcript", a.clientTranscript);
    if (a.durationS !== undefined) fd.set("duration_s", String(Math.round(a.durationS)));
    if (a.audio) fd.set("audio", a.audio, "answer.wav");
    return apiRequest<AttemptResult>(`/api/workspace/question-bank/${id}/attempts`, { method: "POST", body: fd, timeoutMs: 90000 });
  },
  // admin
  create: (q: QuestionInput) => apiRequest<QuestionItem>("/api/workspace/question-bank", { method: "POST", body: JSON.stringify(q) }),
  update: (id: number, q: Partial<QuestionInput>) =>
    apiRequest<QuestionItem>(`/api/workspace/question-bank/${id}`, { method: "PATCH", body: JSON.stringify(q) }),
  archive: (id: number) => apiRequest<QuestionItem>(`/api/workspace/question-bank/${id}/archive`, { method: "POST" }),
  restore: (id: number) => apiRequest<QuestionItem>(`/api/workspace/question-bank/${id}/restore`, { method: "POST" }),
  remove: (id: number) => apiRequest<{ deleted: boolean }>(`/api/workspace/question-bank/${id}`, { method: "DELETE" }),
};
