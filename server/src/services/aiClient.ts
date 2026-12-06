/**
 * Typed client for the stateless Python AI/speech service (ai-service/, FastAPI).
 * Contract: docs/AI_SERVICE_CONTRACT.md. Auth: `X-Service-Token: $AI_SERVICE_TOKEN`.
 *
 * The TypeScript backend owns all persistence; it sends the AI service only the data a computation needs
 * (audio bytes, transcripts, prompt text, question-bank rows) and stores the structured result itself.
 * Tests replace the implementation with `setAiClient(fake)`.
 */
import { config } from "../config.js";
import type { LivePlan, LiveTopic } from "../db/schema/liveInterviews.js";
import { HttpError } from "../lib/http.js";
import { getRequestId, logger } from "../lib/logger.js";

export type Json = Record<string, unknown>;

export interface AudioInspect {
  duration_s: number;
  sample_rate: number;
  channels: number;
}
export interface AudioAnalysis {
  metrics: Record<string, number | string | null>;
  segments: Array<{ kind: "speech" | "silence"; start_s: number; end_s: number }>;
  issues: Array<{ type: string; severity: string; start_s: number; end_s: number; description: string }>;
  note: string;
}
export interface SpeechAnalysis {
  word_count: number;
  speaking_rate_wpm: number | null;
  speech_duration_s: number | null;
  silence_duration_s: number | null;
  speech_to_silence_ratio: number | null;
  filler_count: number;
  filler_rate_per_min: number;
  filler_breakdown: Record<string, number>;
  repeated_phrases: Record<string, number>;
  pause_count: number;
  avg_pause_s: number | null;
  longest_pause_s: number | null;
  audio_quality_status: string;
  audio_analysis: AudioAnalysis | null;
  waveform_peaks: number[];
  word_timestamps: Array<{ word: string; start_s: number; end_s: number; alignment: string }>;
}
export interface AsrResult {
  text: string;
  latency_ms: number;
  language: string | null;
  provider: string;
}
export interface WerResult {
  wer: number;
  cer: number;
  transcript_diff: { missing_words: string[]; extra_or_repeated_words: string[] };
}
export interface ResumeParse {
  text: string;
  skills: string[];
  summary: string;
  projects: string[];
  experience: string[];
  education: string[];
  achievements: string[];
  claims: Array<{ claim_type: string; title: string; claim_text: string; technologies: string[]; quantified_impact: string }>;
  /** Profile suggestions extracted from the resume (contact details found locally; never guessed). */
  profile?: Json;
}
export interface JdAnalysis {
  analysis_mode: string;
  extracted_skills: string[];
  key_requirements: string[];
  matched_skills: string[];
  missing_skills: string[];
  match_score: number | null;
  analysis_summary: string;
  /** Structured JD fields (required/preferred skills, responsibilities, tools, competencies, ...). */
  details?: Json;
}
export interface PromptRef {
  version: string;
  system_prompt: string | null;
}
export interface BankItem {
  topic: string;
  difficulty: string;
  category: string;
  question_text: string;
  expected_points: string[];
  tags: string[];
}
export interface ClaimRef {
  claim_type: string;
  title: string;
  claim_text: string;
  technologies: string[];
}
export interface GeneratedQuestion {
  question: string;
  topic: string;
  difficulty: string;
  grounded_in: string;
  interview_mode: string;
  expected_concepts: string[];
}
export interface SessionQuestionsReq {
  target_role: string;
  difficulty: string;
  n: number;
  resume_text: string;
  jd_text: string;
  focus_topics: string[];
  modes: Array<{ mode: string; count: number; duration_minutes: number }>;
  persona: string;
  language: string;
  claims: ClaimRef[];
  question_bank: BankItem[];
  prompt: PromptRef;
}
export interface SessionQuestionsRes {
  questions: GeneratedQuestion[];
  mode: string; // groq | question_bank_fallback
  prompt_version: string;
}
export interface EvaluateReq {
  question: string;
  topic: string;
  answer_text: string;
  speech_metrics: Json;
  interview_mode: string;
  expected_concepts: string[];
  resume_summary: string;
  jd_summary: string;
  /** Admin-written model answer; grading context only (conceptual match, not wording). */
  reference_answer?: string;
  allow_followup: boolean;
  prompt: PromptRef;
  /** Judge context (optional). */
  difficulty?: string;
  category?: string;
  jd_requirements?: string;
  parent_question?: string;
  parent_answer?: string;
}
/** Per-answer judge output kept for the report (criteria with reasons, verdict, confidence ...). */
export interface EvaluationDetails {
  judge_version?: string;
  rubric_profile?: string;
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
  [k: string]: unknown;
}
export interface Evaluation {
  technical_score: number;
  communication_score: number;
  overall_score: number;
  rubric_scores: Record<string, number>;
  correct_concepts: string[];
  missing_concepts: string[];
  incorrect_statements: string[];
  explanation_gap: string;
  transcript_evidence: string[];
  suggested_answer: string;
  feedback: string;
  followup_question: string | null;
  evaluation_mode: string;
  prompt_version: string;
  model_identifier: string;
  evaluation_details?: EvaluationDetails;
}
export interface ReportReq {
  title: string;
  target_role: string;
  turns: Json[];
  prompt: PromptRef;
}
export interface Report {
  report_summary: string;
  strengths: string[];
  improvements: string[];
  recommended_topics: string[];
  skill_scores: Record<string, number>;
  evaluation_mode: string;
  prompt_version: string;
}
export interface QaChecksReq {
  target_role: string;
  resume_text: string;
  jd_text: string;
  sample_answer: string;
  modes: Array<{ mode: string; count: number; duration_minutes: number }>;
  questions: GeneratedQuestion[];
  evaluation: Partial<Evaluation>;
  evaluation_repeat: Partial<Evaluation>;
  valid_schema: boolean;
}
export interface QaChecksRes {
  checks: Record<string, boolean>;
  diagnostics: Json;
}
export interface AiHealth {
  status: string;
  groq_configured: boolean;
  groq_model: string;
  asr_providers: Record<string, boolean>;
  tts_configured?: boolean;
}

/** Everything the interviewer may personalise on. Built by the server from the candidate's own records. */
export interface InterviewerCandidate {
  name: string;
  target_role: string;
  experience_level: string;
  years_experience: number;
  education: string;
  education_items: string[];
  skills: string[];
  projects: string[];
  experience: string[];
  achievements: string[];
  goals: string;
  interests: string[];
  focus_skills: string[];
  claims: ClaimRef[];
  resume_summary: string;
  resume_text: string;
  weak_topics: string[];
  previous_avg_score: number | null;
  /** Optional target job: structured JD fields plus the skills the candidate's resume/profile does not show. */
  job?: Record<string, unknown>;
}
export interface InterviewerPlanReq {
  candidate: InterviewerCandidate;
  config: { interview_type: string; difficulty: string; duration_minutes: number };
  question_bank: BankItem[];
}
export interface InterviewerNextReq {
  target_role: string;
  interview_type: string;
  topics: LiveTopic[];
  closing: string;
  history: Array<{ role: "interviewer" | "candidate"; text: string; kind: string }>;
  current_topic_index: number;
  followups_on_topic: number;
  difficulty_level: number;
  current_question: string;
  current_kind: string;
  followup_expected: string[];
  candidate_answer: string;
  request: "answer" | "skip";
  consecutive_empty: number;
  elapsed_s: number;
  duration_minutes: number;
}
export type InterviewerAction = "follow_up" | "next_topic" | "close" | "repeat" | "clarify";
export interface InterviewerNextRes {
  analysis: Json | null;
  action: InterviewerAction;
  utterance: string;
  next_topic_index: number;
  followups_on_topic: number;
  difficulty_level: number;
  followup_expected?: string[];
  mode: string;
  model_identifier: string;
}
export interface InterviewerReportReq {
  target_role: string;
  interview_type: string;
  exchanges: Array<{ question: string; topic: string; kind: string; answer: string; analysis: Json | null; delivery: Json | null }>;
}
export interface TtsAudio {
  audio: Buffer;
  contentType: string;
}

export interface AiClient {
  health(): Promise<AiHealth>;
  inspectAudio(file: Buffer, filename: string): Promise<AudioInspect>;
  analyzeAudio(file: Buffer, filename: string): Promise<AudioAnalysis>;
  waveform(file: Buffer, filename: string, numPeaks?: number): Promise<number[]>;
  analyzeSpeech(file: Buffer | null, filename: string | null, transcript: string): Promise<SpeechAnalysis>;
  transcribe(file: Buffer, filename: string, provider: string, cfg: Json, language?: string | null): Promise<AsrResult>;
  werCer(reference: string, hypothesis: string): Promise<WerResult>;
  kappa(a: unknown[], b: unknown[]): Promise<number | null>;
  compareRuns(base: Json[], cand: Json[], werThreshold: number): Promise<Json>;
  parseResume(file: Buffer, filename: string): Promise<ResumeParse>;
  extractSkills(text: string): Promise<string[]>;
  /** Plain text of an uploaded .pdf/.docx/.txt/.md document (422 when unreadable). */
  documentText(file: Buffer, filename: string): Promise<{ text: string; characters: number }>;
  analyzeJd(jdText: string, resumeSkills: string[], resumeSummary: string): Promise<JdAnalysis>;
  /** Direct Groq question generation (legacy /api/interview/questions). Throws HttpError(503) if Groq unconfigured. */
  simpleQuestions(resumeSummary: string, jdSummary: string, n: number, difficulty: string): Promise<Json>;
  sessionQuestions(req: SessionQuestionsReq): Promise<SessionQuestionsRes>;
  evaluate(req: EvaluateReq): Promise<Evaluation>;
  report(req: ReportReq): Promise<Report>;
  qaChecks(req: QaChecksReq): Promise<QaChecksRes>;
  interviewerPlan(req: InterviewerPlanReq): Promise<LivePlan>;
  interviewerNext(req: InterviewerNextReq): Promise<InterviewerNextRes>;
  interviewerReport(req: InterviewerReportReq): Promise<Json>;
  /** Throws HttpError(503) when no TTS provider is configured (the browser then uses its own voice). */
  tts(text: string): Promise<TtsAudio>;
}

class HttpAiClient implements AiClient {
  private async call<T>(path: string, init: { json?: unknown; form?: FormData; timeoutMs?: number; query?: string } = {}): Promise<T> {
    const c = config();
    const headers: Record<string, string> = { "X-Service-Token": c.aiServiceToken };
    const reqId = getRequestId();
    if (reqId) headers["X-Request-Id"] = reqId;
    let body: BodyInit | undefined;
    if (init.form) body = init.form;
    else if (init.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.json);
    }
    const start = Date.now();
    let res: Response;
    try {
      res = await fetch(`${c.aiServiceUrl}${path}${init.query ?? ""}`, {
        method: body ? "POST" : "GET",
        headers,
        body,
        signal: AbortSignal.timeout(init.timeoutMs ?? 120_000),
      });
    } catch (e) {
      logger.error({ event: "ai_service_request_failed", path, durationMs: Date.now() - start, err: (e as Error).message }, "AI service unreachable");
      throw new HttpError(503, `AI service unreachable at ${c.aiServiceUrl} (${(e as Error).name})`);
    }
    const durationMs = Date.now() - start;
    const data = (await res.json().catch(() => ({}))) as { detail?: unknown };
    if (!res.ok) {
      // 4xx from the AI service are input problems (e.g. undecodable audio) and pass through; 5xx become 502.
      const status = res.status >= 500 ? (res.status === 503 ? 503 : 502) : res.status;
      logger.warn({ event: "ai_service_error", path, upstreamStatus: res.status, status, durationMs }, "AI service returned error");
      const det = data?.detail as { code?: string; message?: string } | string | undefined;
      const err = new HttpError(status, typeof det === "object" && det?.message ? det.message : (det ?? `AI service error ${res.status}`));
      (err as HttpError & { code?: string }).code = typeof det === "object" ? det?.code : undefined;
      throw err;
    }
    logger.debug({ event: "ai_service_call", path, status: res.status, durationMs }, "AI service call completed");
    return data as T;
  }

  private fileForm(file: Buffer, filename: string, fields: Record<string, string> = {}): FormData {
    const f = new FormData();
    f.append("file", new Blob([new Uint8Array(file)]), filename);
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    return f;
  }

  health() {
    return this.call<AiHealth>("/v1/health", { timeoutMs: 5000 });
  }
  inspectAudio(file: Buffer, filename: string) {
    return this.call<AudioInspect>("/v1/audio/inspect", { form: this.fileForm(file, filename) });
  }
  analyzeAudio(file: Buffer, filename: string) {
    return this.call<AudioAnalysis>("/v1/audio/analyze", { form: this.fileForm(file, filename) });
  }
  async waveform(file: Buffer, filename: string, numPeaks = 120) {
    const r = await this.call<{ peaks: number[] }>("/v1/audio/waveform", {
      form: this.fileForm(file, filename),
      query: `?num_peaks=${numPeaks}`,
    });
    return r.peaks;
  }
  analyzeSpeech(file: Buffer | null, filename: string | null, transcript: string) {
    const form = file ? this.fileForm(file, filename ?? "audio.wav", { transcript }) : new FormData();
    if (!file) form.append("transcript", transcript);
    return this.call<SpeechAnalysis>("/v1/speech/analyze", { form });
  }
  transcribe(file: Buffer, filename: string, provider: string, cfg: Json, language?: string | null) {
    const fields: Record<string, string> = { provider, config: JSON.stringify(cfg ?? {}) };
    if (language) fields.language = language;
    return this.call<AsrResult>("/v1/asr/transcribe", { form: this.fileForm(file, filename, fields), timeoutMs: 600_000 });
  }
  werCer(reference: string, hypothesis: string) {
    return this.call<WerResult>("/v1/metrics/wer", { json: { reference, hypothesis } });
  }
  async kappa(a: unknown[], b: unknown[]) {
    return (await this.call<{ kappa: number | null }>("/v1/metrics/kappa", { json: { a, b } })).kappa;
  }
  compareRuns(base: Json[], cand: Json[], werThreshold: number) {
    return this.call<Json>("/v1/metrics/compare-runs", { json: { base, cand, wer_threshold: werThreshold } });
  }
  parseResume(file: Buffer, filename: string) {
    return this.call<ResumeParse>("/v1/text/resume", { form: this.fileForm(file, filename) });
  }
  async extractSkills(text: string) {
    return (await this.call<{ skills: string[] }>("/v1/text/skills", { json: { text } })).skills;
  }
  documentText(file: Buffer, filename: string) {
    return this.call<{ text: string; characters: number }>("/v1/text/document", { form: this.fileForm(file, filename) });
  }
  analyzeJd(jdText: string, resumeSkills: string[], resumeSummary: string) {
    return this.call<JdAnalysis>("/v1/llm/jd-analyze", {
      json: { jd_text: jdText, resume_skills: resumeSkills, resume_summary: resumeSummary },
    });
  }
  simpleQuestions(resumeSummary: string, jdSummary: string, n: number, difficulty: string) {
    return this.call<Json>("/v1/llm/questions/simple", {
      json: { resume_summary: resumeSummary, jd_summary: jdSummary, n, difficulty },
    });
  }
  sessionQuestions(req: SessionQuestionsReq) {
    return this.call<SessionQuestionsRes>("/v1/llm/questions/session", { json: req });
  }
  evaluate(req: EvaluateReq) {
    return this.call<Evaluation>("/v1/llm/evaluate", { json: req });
  }
  report(req: ReportReq) {
    return this.call<Report>("/v1/llm/report", { json: req });
  }
  qaChecks(req: QaChecksReq) {
    return this.call<QaChecksRes>("/v1/qa/checks", { json: req });
  }
  interviewerPlan(req: InterviewerPlanReq) {
    return this.call<LivePlan>("/v1/interviewer/plan", { json: req, timeoutMs: 45_000 });
  }
  interviewerNext(req: InterviewerNextReq) {
    return this.call<InterviewerNextRes>("/v1/interviewer/next", { json: req, timeoutMs: 40_000 });
  }
  interviewerReport(req: InterviewerReportReq) {
    return this.call<Json>("/v1/interviewer/report", { json: req, timeoutMs: 60_000 });
  }
  async tts(text: string): Promise<TtsAudio> {
    const c = config();
    const headers: Record<string, string> = { "X-Service-Token": c.aiServiceToken, "Content-Type": "application/json" };
    const reqId = getRequestId();
    if (reqId) headers["X-Request-Id"] = reqId;
    const start = Date.now();
    let res: Response;
    try {
      res = await fetch(`${c.aiServiceUrl}/v1/tts/synthesize`, {
        method: "POST",
        headers,
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      logger.error({ event: "ai_service_tts_failed", durationMs: Date.now() - start, err: (e as Error).message }, "AI TTS unreachable");
      throw new HttpError(503, `AI service unreachable at ${c.aiServiceUrl} (${(e as Error).name})`);
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { detail?: unknown };
      logger.warn({ event: "ai_service_tts_error", upstreamStatus: res.status, durationMs: Date.now() - start }, "AI TTS error");
      throw new HttpError(res.status === 503 ? 503 : 502, data?.detail ?? `TTS error ${res.status}`);
    }
    logger.debug({ event: "ai_service_tts_ok", durationMs: Date.now() - start }, "AI TTS completed");
    return { audio: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "audio/wav" };
  }
}

let current: AiClient = new HttpAiClient();
export const ai = () => current;
/** Tests only: swap in a fake implementation. */
export function setAiClient(c: AiClient | null) {
  current = c ?? new HttpAiClient();
}
