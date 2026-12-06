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
  InterviewModeSpec,
  InterviewSessionDetail,
  InterviewSessionSummary,
  InterviewTurn,
  JobDescription,
  LoginResponse,
  ModelRecordItem,
  PreparationPlan,
  PreparationTask,
  QAAssignmentItem,
  QuestionBankItem,
  ReadinessProfile,
  ResumeClaim,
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
      readiness: DashboardData["readiness"];
      preparation_plan: DashboardData["preparation_plan"];
    }>("/api/workspace/progress"),
  getProfile: () => apiRequest<CandidateProfile>("/api/workspace/profile"),
  updateProfile: (payload: Omit<CandidateProfile, "user_id" | "name" | "email" | "updated_at" | "readiness_completed">) =>
    apiRequest<CandidateProfile>("/api/workspace/profile", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  getAssessmentQuestions: () =>
    apiRequest<{
      target_roles: string[];
      interview_modes: Array<{ id: string; label: string; purpose: string }>;
      technical_questions: Array<{
        id: string;
        topic: string;
        difficulty: string;
        question: string;
        options: Array<{ id: string; text: string }>;
      }>;
    }>("/api/workspace/assessment/questions"),
  getAssessment: () =>
    apiRequest<{
      assessment: { id: number; status: string; current_step: number; responses: Record<string, unknown> } | null;
      readiness_profile: ReadinessProfile | null;
    }>("/api/workspace/assessment"),
  saveAssessmentProgress: (payload: { current_step: number; responses: Record<string, unknown> }) =>
    apiRequest<{ id: number; status: string; current_step: number; responses: Record<string, unknown> }>(
      "/api/workspace/assessment/progress",
      { method: "PUT", body: JSON.stringify(payload) }
    ),
  submitAssessment: (payload: { current_step: number; responses: Record<string, unknown> }) =>
    apiRequest<{ assessment_id: number; readiness_profile: ReadinessProfile }>("/api/workspace/assessment/submit", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getPlan: () => apiRequest<{ plan: PreparationPlan | null }>("/api/workspace/plan"),
  generatePlan: (duration_days = 7) =>
    apiRequest<{ plan: PreparationPlan }>("/api/workspace/plan/generate", {
      method: "POST",
      body: JSON.stringify({ duration_days }),
    }),
  updatePlanTask: (taskId: number, payload: { status?: string; due_date?: string; notes?: string }) =>
    apiRequest<PreparationTask>(`/api/workspace/plan/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  listResumes: () => apiRequest<ResumeDocument[]>("/api/workspace/resumes"),
  uploadResume: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return apiRequest<ResumeDocument>("/api/workspace/resumes", { method: "POST", body: fd, timeoutMs: 90_000 });
  },
  listClaims: () => apiRequest<ResumeClaim[]>("/api/workspace/claims"),
  updateClaim: (claimId: number, payload: Partial<Pick<ResumeClaim, "title" | "claim_text" | "technologies" | "quantified_impact" | "verified_explained">>) =>
    apiRequest<ResumeClaim>(`/api/workspace/claims/${claimId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  downloadResume: (id: number) => apiFetchBlob(`/api/workspace/resumes/${id}/download`),
  deleteResume: (id: number) => apiRequest<{ deleted: boolean }>(`/api/workspace/resumes/${id}`, { method: "DELETE" }),
  listJDs: () => apiRequest<JobDescription[]>("/api/workspace/job-descriptions"),
  uploadJD: (file: File, meta: { title?: string; company?: string } = {}) => {
    const fd = new FormData();
    fd.append("file", file);
    if (meta.title) fd.append("title", meta.title);
    if (meta.company) fd.append("company", meta.company);
    return apiRequest<JobDescription>("/api/workspace/job-descriptions/upload", { method: "POST", body: fd, timeoutMs: 90_000 });
  },
  updateJD: (id: number, payload: { title?: string; company?: string; raw_text?: string }) =>
    apiRequest<JobDescription>(`/api/workspace/job-descriptions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
      timeoutMs: 90_000,
    }),
  createJD: (payload: { title: string; company: string; raw_text: string }) =>
    apiRequest<JobDescription>("/api/workspace/job-descriptions", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: 90_000,
    }),
  reanalyzeJD: (id: number) =>
    apiRequest<JobDescription>(`/api/workspace/job-descriptions/${id}/analyze`, { method: "POST", timeoutMs: 90_000 }),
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
  compare: (sessionA: number, sessionB: number) =>
    apiRequest<{
      session_a: {
        id: number;
        title: string;
        target_role: string;
        rubric_version: string;
        technical_score: number | null;
        communication_score: number | null;
        avg_wpm: number | null;
        total_fillers: number;
        avg_pause_s: number | null;
        rubric_averages: Record<string, number | null>;
      };
      session_b: {
        id: number;
        title: string;
        target_role: string;
        rubric_version: string;
        technical_score: number | null;
        communication_score: number | null;
        avg_wpm: number | null;
        total_fillers: number;
        avg_pause_s: number | null;
        rubric_averages: Record<string, number | null>;
      };
      rubric_compatible: boolean;
      compatibility_note: string;
      deltas: { technical_score: number | null; communication_score: number | null; fillers: number };
    }>(`/api/interviews/compare?session_a=${sessionA}&session_b=${sessionB}`),
  questionHistory: (topic?: string) =>
    apiRequest<
      Array<{
        turn_id: number;
        session_id: number;
        session_title: string;
        topic: string;
        interview_mode: string;
        question_text: string;
        technical_score: number | null;
        communication_score: number | null;
        rubric_scores: Record<string, number>;
        speaking_rate_wpm: number | null;
        filler_count: number;
        has_audio: boolean;
        answered_at: string | null;
      }>
    >(`/api/interviews/question-history${topic ? `?topic=${encodeURIComponent(topic)}` : ""}`),
  create: (payload: {
    title?: string;
    target_role: string;
    difficulty: string;
    question_count: number;
    modes?: InterviewModeSpec[];
    interviewer_persona?: string;
    interview_language?: string;
    planned_duration_minutes?: number;
    resume_id?: number | null;
    job_description_id?: number | null;
    focus_topics?: string[];
    selected_claim_ids?: number[];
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
      evaluation_error: string | null;
      session_duration_s: number;
    }>(`/api/interviews/${sessionId}/turns/${turnId}/answer`, {
      method: "POST",
      body: fd,
      timeoutMs: 120000,
    });
  },
  retryEvaluation: (sessionId: number, turnId: number) =>
    apiRequest<{ turn: InterviewTurn; evaluation_error: string | null }>(`/api/interviews/${sessionId}/turns/${turnId}/evaluate`, {
      method: "POST",
      timeoutMs: 120000,
    }),
  addNote: (sessionId: number, payload: { turn_id: number; timestamp_s: number; note_text: string }) =>
    apiRequest<{ id: number; turn_id: number; timestamp_s: number; note_text: string; created_at: string }>(
      `/api/interviews/${sessionId}/notes`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  deleteNote: (sessionId: number, noteId: number) =>
    apiRequest<{ deleted: boolean }>(`/api/interviews/${sessionId}/notes/${noteId}`, { method: "DELETE" }),
  upsertBookmark: (sessionId: number, payload: { turn_id: number; label: string; needs_revision: boolean }) =>
    apiRequest<{ id: number; turn_id: number; label: string; needs_revision: boolean }>(
      `/api/interviews/${sessionId}/bookmarks`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  deleteBookmark: (sessionId: number, turnId: number) =>
    apiRequest<{ deleted: boolean }>(`/api/interviews/${sessionId}/bookmarks/${turnId}`, { method: "DELETE" }),
  reviewTurn: (sessionId: number, turnId: number, payload: { human_review_score: number; human_review_comment: string }) =>
    apiRequest<{ turn_id: number; human_review_score: number; human_review_comment: string }>(
      `/api/interviews/${sessionId}/turns/${turnId}/review`,
      { method: "PATCH", body: JSON.stringify(payload) }
    ),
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
      transcript_diff: { missing_words: string[]; extra_or_repeated_words: string[] } | null;
      speech_analytics: {
        word_count: number;
        speaking_rate_wpm: number | null;
        speech_duration_s: number | null;
        silence_duration_s: number | null;
        speech_to_silence_ratio: number | null;
        filler_count: number;
        filler_breakdown: Record<string, number>;
        repeated_phrases: Record<string, number>;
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
  getBlindEval: (eid: number) =>
    apiRequest<{
      experiment_id: number;
      pairs: Array<{
        sample_id: number;
        option_a_hypothesis: string;
        option_b_hypothesis: string;
        /** Only present after this reviewer has rated the pair. */
        mapping?: Record<string, number>;
      }>;
      submitted: Array<{
        id: number;
        sample_id: number;
        preferred_choice: string;
        mapping: Record<string, number>;
        correctness_a: number;
        correctness_b: number;
        intelligibility_a: number;
        intelligibility_b: number;
        missing_words_note: string;
        comment: string;
      }>;
      model_preference: { wins_by_model_version: Record<string, number>; ties_or_neither: number; n: number };
    }>(`/api/experiments/${eid}/blind-eval`),
  submitBlindEval: (
    eid: number,
    payload: {
      sample_id: number;
      preferred_choice: string;
      correctness_a: number;
      correctness_b: number;
      intelligibility_a: number;
      intelligibility_b: number;
      missing_words_note?: string;
      comment?: string;
    }
  ) =>
    apiRequest<{ id: number; preferred_choice: string; revealed_mapping: Record<string, number> }>(
      `/api/experiments/${eid}/blind-eval`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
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
  listPrompts: () =>
    apiRequest<
      Array<{
        id: number;
        name: string;
        version: string;
        system_prompt: string;
        model_identifier: string;
        is_active: boolean;
        created_at: string;
      }>
    >("/api/ml-lab/prompts"),
  createPrompt: (payload: { name: string; version: string; system_prompt: string; is_active: boolean; model_identifier?: string }) =>
    apiRequest<{ id: number; name: string; version: string }>("/api/ml-lab/prompts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  activatePrompt: (id: number) =>
    apiRequest<{ id: number; is_active: boolean }>(`/api/ml-lab/prompts/${id}/activate`, { method: "PATCH" }),
  listQATests: () =>
    apiRequest<{
      reliability: {
        total_runs: number;
        pass_rate: number | null;
        duplicate_question_rate: number | null;
        invalid_response_rate: number | null;
        unsupported_feedback_rate: number | null;
        context_retention_failure_rate: number | null;
        invented_skill_rate: number | null;
        false_missing_concept_rate: number | null;
        evaluation_consistency_rate: number | null;
        avg_latency_ms: number | null;
      };
      runs: Array<{
        id: number;
        prompt_version_id: number | null;
        test_name: string;
        checks: Record<string, boolean>;
        passed: boolean;
        latency_ms: number;
        failure_reason: string;
        generated_output: Record<string, unknown>;
        created_at: string;
      }>;
    }>("/api/ml-lab/qa-tests"),
  runQATest: (
    payload: {
      prompt_version_id?: number | null;
      target_role?: string;
      resume_text?: string;
      jd_text?: string;
      sample_answer?: string;
    } = {}
  ) =>
    apiRequest<{ id: number; test_name: string; checks: Record<string, boolean>; passed: boolean; latency_ms: number }>(
      "/api/ml-lab/qa-tests/run",
      { method: "POST", body: JSON.stringify(payload), timeoutMs: 120000 }
    ),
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
  listInterviews: () =>
    apiRequest<
      Array<{
        id: number;
        title: string;
        target_role: string;
        candidate_id: number;
        candidate_name: string;
        status: string;
        technical_score: number | null;
        communication_score: number | null;
        started_at: string;
      }>
    >("/api/admin/interviews"),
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
  auditLogs: (params?: string | { action?: string; role?: string; user_q?: string; from?: string; to?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (typeof params === "string") {
      if (params) qs.set("action", params);
    } else if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== "") qs.set(k, String(v));
      });
    }
    const query = qs.toString();
    return apiRequest<
      Array<{
        id: number;
        user_id: number | null;
        user_name?: string | null;
        user_email?: string | null;
        user_role?: string;
        action: string;
        resource: string;
        resource_type?: string;
        resource_id?: string;
        detail?: string;
        metadata?: Record<string, unknown>;
        at: string;
      }>
    >(`/api/admin/audit-logs${query ? `?${query}` : ""}`);
  },
  getSettings: () =>
    apiRequest<Array<{ key: string; value: unknown; description: string; updated_at: string | null }>>("/api/admin/settings"),
  updateSettings: (settings: Record<string, unknown>) =>
    apiRequest<Array<{ key: string; value: unknown; description: string; updated_at: string | null }>>("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({ settings }),
    }),
};
