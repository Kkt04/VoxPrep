import { apiFetchBlob, apiRequest } from "./client";
import type {
  AnnotationItem,
  AudioAnalysisResult,
  AuthUser,
  CandidateProfile,
  DashboardData,
  DatasetItem,
  DatasetSampleItem,
  ExperimentItem,
  InterviewSessionDetail,
  InterviewSessionSummary,
  InterviewTurn,
  JobDescription,
  LoginResponse,
  ModelRecordItem,
  QAAssignmentItem,
  QuestionBankItem,
  ResumeDocument,
} from "./types";

export const authApi = {
  register: (payload: { email: string; name: string; password: string }) =>
    apiRequest<{ id: number; email: string; role: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRedirect: true,
    }),
  login: (payload: { email: string; password: string; remember_me?: boolean }) =>
    apiRequest<LoginResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRedirect: true,
    }),
  demoAccounts: () =>
    apiRequest<{
      enabled: boolean;
      accounts: Array<{ role: "candidate" | "reviewer" | "admin"; name: string; email: string; password: string }>;
    }>("/api/auth/demo-accounts", { skipAuthRedirect: true }),
  me: () => apiRequest<AuthUser>("/api/auth/me", { skipAuthRedirect: true }),
  logout: () => apiRequest<{ logged_out: boolean }>("/api/auth/logout", { method: "POST", skipAuthRedirect: true }),
};

export const workspaceApi = {
  dashboard: () => apiRequest<DashboardData>("/api/workspace/dashboard"),
  progress: () =>
    apiRequest<{
      overview: DashboardData["overview"];
      trends: DashboardData["trends"];
      skill_gaps: DashboardData["skill_gaps"];
      speech_snapshot: DashboardData["speech_snapshot"];
    }>("/api/workspace/progress"),
  getProfile: () => apiRequest<CandidateProfile>("/api/workspace/profile"),
  updateProfile: (payload: Omit<CandidateProfile, "user_id" | "name" | "email" | "updated_at">) =>
    apiRequest<CandidateProfile>("/api/workspace/profile", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  listResumes: () => apiRequest<ResumeDocument[]>("/api/workspace/resumes"),
  uploadResume: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return apiRequest<ResumeDocument>("/api/workspace/resumes", { method: "POST", body: fd });
  },
  downloadResume: (id: number) => apiFetchBlob(`/api/workspace/resumes/${id}/download`),
  deleteResume: (id: number) => apiRequest<{ deleted: boolean }>(`/api/workspace/resumes/${id}`, { method: "DELETE" }),
  listJDs: () => apiRequest<JobDescription[]>("/api/workspace/job-descriptions"),
  createJD: (payload: { title: string; company: string; raw_text: string }) =>
    apiRequest<JobDescription>("/api/workspace/job-descriptions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  reanalyzeJD: (id: number) =>
    apiRequest<JobDescription>(`/api/workspace/job-descriptions/${id}/analyze`, { method: "POST" }),
  deleteJD: (id: number) =>
    apiRequest<{ deleted: boolean }>(`/api/workspace/job-descriptions/${id}`, { method: "DELETE" }),
  listQuestionBank: (params: { topic?: string; difficulty?: string; category?: string; q?: string; page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiRequest<{ items: QuestionBankItem[]; total: number; page: number; page_size: number; topics: string[] }>(
      `/api/workspace/question-bank?${qs.toString()}`
    );
  },
  addQuestion: (payload: {
    topic: string;
    difficulty: string;
    category: string;
    question_text: string;
    expected_points: string[];
    tags: string[];
  }) =>
    apiRequest<QuestionBankItem>("/api/workspace/question-bank", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export const interviewsApi = {
  list: (params: { status?: string; difficulty?: string; q?: string; sort?: string; page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiRequest<{ items: InterviewSessionSummary[]; total: number; page: number; page_size: number }>(
      `/api/interviews?${qs.toString()}`
    );
  },
  create: (payload: {
    title?: string;
    target_role: string;
    difficulty: string;
    question_count: number;
    resume_id?: number | null;
    job_description_id?: number | null;
    focus_topics?: string[];
  }) =>
    apiRequest<InterviewSessionDetail>("/api/interviews", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  get: (id: number) => apiRequest<InterviewSessionDetail>(`/api/interviews/${id}`),
  submitAnswer: (
    sessionId: number,
    turnId: number,
    payload: {
      audio?: Blob | File | null;
      audioFilename?: string;
      answer_text?: string;
      transcript_text?: string;
      reference_transcript?: string;
      asr_provider?: string;
      generate_followup?: boolean;
    }
  ) => {
    const fd = new FormData();
    if (payload.audio) {
      fd.append("audio", payload.audio, payload.audioFilename || "recording.wav");
    }
    fd.append("answer_text", payload.answer_text || "");
    fd.append("transcript_text", payload.transcript_text || "");
    fd.append("reference_transcript", payload.reference_transcript || "");
    fd.append("asr_provider", payload.asr_provider || "");
    fd.append("generate_followup", String(payload.generate_followup ?? true));
    return apiRequest<{
      turn: InterviewTurn;
      followup_turn: InterviewTurn | null;
      asr_note: string | null;
      session_duration_s: number;
    }>(`/api/interviews/${sessionId}/turns/${turnId}/answer`, {
      method: "POST",
      body: fd,
      timeoutMs: 60000,
    });
  },
  getTurnAudio: (sessionId: number, turnId: number) => apiFetchBlob(`/api/interviews/${sessionId}/turns/${turnId}/audio`),
  complete: (sessionId: number) =>
    apiRequest<InterviewSessionDetail>(`/api/interviews/${sessionId}/complete`, { method: "POST", timeoutMs: 45000 }),
  downloadMarkdownReport: (sessionId: number) => apiFetchBlob(`/api/interviews/${sessionId}/report?format=md`),
  delete: (sessionId: number) => apiRequest<{ deleted: boolean }>(`/api/interviews/${sessionId}`, { method: "DELETE" }),
};

export const speechApi = {
  listDatasets: () => apiRequest<DatasetItem[]>("/api/datasets"),
  createDataset: (payload: { name: string; description?: string }) =>
    apiRequest<DatasetItem>("/api/datasets", { method: "POST", body: JSON.stringify(payload) }),
  deleteDataset: (id: number) => apiRequest<{ deleted: boolean }>(`/api/datasets/${id}`, { method: "DELETE" }),
  listSamples: (datasetId: number, params: { language?: string; condition?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.language) qs.set("language", params.language);
    if (params.condition) qs.set("condition", params.condition);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiRequest<DatasetSampleItem[]>(`/api/datasets/${datasetId}/samples${suffix}`);
  },
  uploadSample: (
    datasetId: number,
    payload: { file: File; reference_text?: string; language?: string; condition?: string }
  ) => {
    const fd = new FormData();
    fd.append("file", payload.file);
    fd.append("reference_text", payload.reference_text || "");
    fd.append("language", payload.language || "");
    fd.append("condition", payload.condition || "");
    return apiRequest<DatasetSampleItem & { dataset_version: number }>(`/api/datasets/${datasetId}/samples`, {
      method: "POST",
      body: fd,
    });
  },
  exportCsv: (datasetId: number) => apiFetchBlob(`/api/datasets/${datasetId}/export.csv`),
  sampleWaveform: (sampleId: number) =>
    apiRequest<{
      sample: DatasetSampleItem & { reference_text: string | null };
      peaks: number[];
      analysis: AudioAnalysisResult;
      speech: {
        speaking_rate_wpm: number | null;
        filler_count: number;
        avg_pause_s: number | null;
        audio_quality_status: string;
      };
    }>(`/api/samples/${sampleId}/waveform`),
  sampleAudio: (sampleId: number) => apiFetchBlob(`/api/samples/${sampleId}/audio`),
  transcribe: (payload: { sample_id?: number; file?: File; provider: string; language?: string; reference_text?: string }) => {
    const fd = new FormData();
    if (payload.sample_id !== undefined) fd.append("sample_id", String(payload.sample_id));
    if (payload.file) fd.append("file", payload.file);
    fd.append("provider", payload.provider);
    fd.append("language", payload.language || "");
    fd.append("reference_text", payload.reference_text || "");
    return apiRequest<{
      provider: string;
      transcript: string;
      language: string | null;
      latency_ms: number;
      reference_text: string | null;
      wer: number | null;
      cer: number | null;
      speech_analytics: {
        word_count: number;
        speaking_rate_wpm: number | null;
        filler_count: number;
        filler_breakdown: Record<string, number>;
        pause_count: number;
        avg_pause_s: number | null;
        audio_quality_status: string;
      };
    }>("/api/speech/transcribe", { method: "POST", body: fd, timeoutMs: 60000 });
  },
  listSampleAnnotations: (sampleId: number) => apiRequest<AnnotationItem[]>(`/api/samples/${sampleId}/annotations`),
  listAllAnnotations: (params: { status?: string; label?: string; page?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiRequest<{ items: AnnotationItem[]; total: number; page: number; page_size: number }>(
      `/api/annotations?${qs.toString()}`
    );
  },
  createAnnotation: (payload: { sample_id: number; label: string; start_s: number; end_s: number; comment: string }) =>
    apiRequest<{ id: number; status: string }>("/api/annotations", { method: "POST", body: JSON.stringify(payload) }),
  reviewAnnotation: (aid: number, status: "approved" | "rejected") =>
    apiRequest<{ id: number; status: string }>(`/api/annotations/${aid}/review`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  agreement: (authorA: number, authorB: number) =>
    apiRequest<{ n_items: number; kappa: number | null; note?: string }>(
      `/api/annotations/agreement?author_a=${authorA}&author_b=${authorB}`
    ),
};

export const mlLabApi = {
  listModels: () => apiRequest<ModelRecordItem[]>("/api/models"),
  registerModel: (payload: { name: string; provider: string }) =>
    apiRequest<{ id: number; name: string; provider: string }>("/api/models", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  addVersion: (modelId: number, payload: { version: string; config: Record<string, unknown>; is_baseline: boolean }) =>
    apiRequest<{ id: number; version: string }>(`/api/models/${modelId}/versions`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listExperiments: (params: { status?: string; dataset_id?: number; page?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiRequest<{ items: ExperimentItem[]; total: number; page: number; page_size: number }>(
      `/api/experiments?${qs.toString()}`
    );
  },
  createExperiment: (payload: { dataset_id: number; model_a_version_id: number; model_b_version_id?: number | null }) =>
    apiRequest<{ id: number; status: string; dataset_version: number }>("/api/experiments", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  runExperiment: (eid: number) =>
    apiRequest<{ id: number; status: string }>(`/api/experiments/${eid}/run`, { method: "POST", timeoutMs: 120000 }),
  getExperimentResults: (eid: number) =>
    apiRequest<{
      experiment: { id: number; status: string; dataset_version: number; config: Record<string, unknown> };
      summary: ExperimentItem["summary"];
      results: Array<{
        sample_id: number;
        model_version_id: number;
        hypothesis: string;
        reference: string | null;
        wer: number | null;
        cer: number | null;
        latency_ms: number | null;
        failed: boolean;
        error: string;
      }>;
    }>(`/api/experiments/${eid}/results`),
  listRegressions: () =>
    apiRequest<
      Array<{
        id: number;
        dataset_id: number;
        baseline_version_id: number;
        candidate_version_id: number;
        metrics: Record<string, unknown>;
        is_regression: boolean;
        created_at: string;
      }>
    >("/api/regression"),
  runRegression: (payload: {
    dataset_id: number;
    baseline_experiment_id: number;
    baseline_version_id: number;
    candidate_experiment_id: number;
    candidate_version_id: number;
    wer_threshold?: number;
    latency_threshold_pct?: number;
    failure_threshold?: number;
  }) =>
    apiRequest<Record<string, unknown>>("/api/regression", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  modelPerformance: () =>
    apiRequest<
      Array<{
        model_version_id: number;
        model_name: string;
        provider: string;
        version: string;
        is_baseline: boolean;
        n: number;
        failures: number;
        mean_wer: number | null;
        mean_cer: number | null;
        mean_latency_ms: number;
      }>
    >("/api/models/performance"),
};

export const adminApi = {
  analytics: () =>
    apiRequest<{
      users: { total: number; by_role: Record<string, number> };
      interviews: { total: number; completed: number; avg_score: number | null };
      ml_lab: { datasets: number; samples: number; models: number; experiments: number; regressions: number; flagged_regressions: number };
      qa: { pending_annotations: number; approved_annotations: number; rejected_annotations: number; open_assignments: number };
    }>("/api/admin/analytics"),
  listUsers: (params: { role?: string; q?: string; page?: number } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiRequest<{
      items: Array<{ id: number; email: string; name: string; role: string; is_active: boolean; created_at: string }>;
      total: number;
      page: number;
      page_size: number;
    }>(`/api/admin/users?${qs.toString()}`);
  },
  updateUser: (userId: number, payload: { role?: string; is_active?: boolean }) =>
    apiRequest<{ id: number; email: string; name: string; role: string; is_active: boolean }>(`/api/admin/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  listQAAssignments: (status?: string) =>
    apiRequest<QAAssignmentItem[]>(`/api/qa/assignments${status ? `?status=${status}` : ""}`),
  createQAAssignment: (payload: {
    title: string;
    dataset_id: number;
    assignee_id: number;
    priority: string;
    due_date?: string;
    notes?: string;
  }) =>
    apiRequest<QAAssignmentItem>("/api/qa/assignments", { method: "POST", body: JSON.stringify(payload) }),
  updateQAAssignment: (id: number, payload: { status?: string; priority?: string; notes?: string }) =>
    apiRequest<{ id: number; status: string; priority: string; notes: string }>(`/api/qa/assignments/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  auditLogs: (action?: string) =>
    apiRequest<Array<{ id: number; user_id: number | null; action: string; resource: string; detail?: string; at: string }>>(
      `/api/admin/audit-logs${action ? `?action=${encodeURIComponent(action)}` : ""}`
    ),
  getSettings: () =>
    apiRequest<Array<{ key: string; value: unknown; description: string; updated_at: string | null }>>("/api/admin/settings"),
  updateSettings: (settings: Record<string, unknown>) =>
    apiRequest<Array<{ key: string; value: unknown; description: string; updated_at: string | null }>>("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({ settings }),
    }),
};
