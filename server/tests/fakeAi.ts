/**
 * Deterministic stand-in for the Python AI service, used by API tests (clearly a MOCK).
 * Shapes follow docs/AI_SERVICE_CONTRACT.md. Real-service behaviour is covered by tests/aiService.live.test.ts.
 */
import { HttpError } from "../src/lib/http.js";
import type {
  AiClient,
  AiHealth,
  AsrResult,
  AudioAnalysis,
  AudioInspect,
  EvaluateReq,
  Evaluation,
  JdAnalysis,
  Json,
  QaChecksReq,
  QaChecksRes,
  Report,
  ReportReq,
  ResumeParse,
  SessionQuestionsReq,
  SessionQuestionsRes,
  SpeechAnalysis,
  WerResult,
} from "../src/services/aiClient.js";

const SKILLS = ["Python", "FastAPI", "PostgreSQL", "Docker", "React", "TypeScript", "Redis", "Kubernetes", "ASR", "System Design"];
const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9']+/g) ?? [];

function wavInfo(buf: Buffer): AudioInspect {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new HttpError(422, "Unsupported or corrupted audio file");
  }
  const channels = buf.readUInt16LE(22);
  const sr = buf.readUInt32LE(24);
  const bytes = buf.readUInt32LE(40);
  return { duration_s: bytes / (sr * channels * 2), sample_rate: sr, channels };
}

function editDistance(a: string[], b: string[]): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

export class FakeAi implements AiClient {
  calls: Array<{ method: string; args: unknown }> = [];
  /** Per-provider canned transcripts for ASR tests. */
  asrText: Record<string, string> = { mock: "hello world" };

  private log(method: string, args: unknown) {
    this.calls.push({ method, args });
  }

  async health(): Promise<AiHealth> {
    return { status: "ok", groq_configured: false, groq_model: "", asr_providers: { mock: true } };
  }
  async inspectAudio(file: Buffer): Promise<AudioInspect> {
    this.log("inspectAudio", file.length);
    return wavInfo(file);
  }
  async analyzeAudio(file: Buffer): Promise<AudioAnalysis> {
    const info = wavInfo(file);
    return {
      metrics: { duration_s: info.duration_s, sample_rate: info.sample_rate, channels: info.channels, rms_dbfs: -18, peak: 0.3, speech_ratio: 0.6 },
      segments: [
        { kind: "silence", start_s: 0, end_s: 0.2 },
        { kind: "speech", start_s: 0.2, end_s: 1.2 },
        { kind: "silence", start_s: 1.2, end_s: 1.8 },
        { kind: "speech", start_s: 1.8, end_s: 2.6 },
      ],
      issues: [],
      note: "fake",
    };
  }
  async waveform(_file: Buffer, _f: string, n = 120) {
    return Array.from({ length: n }, (_, i) => Math.abs(Math.sin(i / 5)));
  }
  async analyzeSpeech(file: Buffer | null, _fn: string | null, transcript: string): Promise<SpeechAnalysis> {
    this.log("analyzeSpeech", { hasAudio: !!file, transcript });
    const w = words(transcript);
    const fillers = w.filter((x) => ["um", "uh", "like", "basically"].includes(x));
    const breakdown: Record<string, number> = {};
    fillers.forEach((f) => (breakdown[f] = (breakdown[f] ?? 0) + 1));
    const audio = file ? await this.analyzeAudio(file) : null;
    const dur = file ? wavInfo(file).duration_s : 0;
    return {
      word_count: w.length,
      speaking_rate_wpm: file && w.length ? Math.round((w.length / 1.8) * 600) / 10 : null,
      speech_duration_s: file ? 1.8 : null,
      silence_duration_s: file ? Math.max(0, dur - 1.8) : null,
      speech_to_silence_ratio: file ? 2.25 : null,
      filler_count: fillers.length,
      filler_rate_per_min: fillers.length,
      filler_breakdown: breakdown,
      repeated_phrases: {},
      pause_count: file ? 1 : 0,
      avg_pause_s: file ? 0.6 : null,
      longest_pause_s: file ? 0.6 : null,
      audio_quality_status: file ? "good" : "unknown",
      audio_analysis: audio,
      waveform_peaks: file ? await this.waveform(file, "", 60) : [],
      word_timestamps: file ? w.map((x, i) => ({ word: x, start_s: 0.2 + i * 0.1, end_s: 0.3 + i * 0.1, alignment: "vad_proportional" })) : [],
    };
  }
  async transcribe(file: Buffer, _fn: string, provider: string, cfg: Json): Promise<AsrResult> {
    this.log("transcribe", { provider, cfg });
    wavInfo(file);
    if (cfg?.fail) throw new HttpError(502, "mock failure");
    const text = (cfg?.default_text as string) ?? this.asrText[provider];
    if (text === undefined) throw new HttpError(503, `ASR provider ${provider} not available`);
    return { text, latency_ms: 1.5, language: "en", provider };
  }
  async werCer(reference: string, hypothesis: string): Promise<WerResult> {
    const r = words(reference);
    const h = words(hypothesis);
    const rc = [...reference.toLowerCase().replace(/\s+/g, " ").trim()];
    const hc = [...hypothesis.toLowerCase().replace(/\s+/g, " ").trim()];
    return {
      wer: r.length ? Math.round((editDistance(r, h) / r.length) * 10000) / 10000 : 0,
      cer: rc.length ? Math.round((editDistance(rc, hc) / rc.length) * 10000) / 10000 : 0,
      transcript_diff: {
        missing_words: r.filter((x: string) => !h.includes(x)),
        extra_or_repeated_words: h.filter((x: string) => !r.includes(x)),
      },
    };
  }
  async kappa(a: unknown[], b: unknown[]) {
    if (!a.length || a.length !== b.length) return null;
    const agree = a.filter((x, i) => x === b[i]).length / a.length;
    return Math.round(agree * 1000) / 1000;
  }
  async compareRuns(base: Json[], cand: Json[], werThreshold: number) {
    const n = Math.min(base.length, cand.length);
    if (n < 5) return { n_common: n, n_scored: n, alerts: [`Only ${n} paired scored samples (<5); no regression verdict.`], is_regression: false, verdict: "insufficient_data" };
    const mean = (xs: Json[]) => xs.reduce((s, x) => s + Number(x.wer ?? 0), 0) / xs.length;
    const delta = mean(cand) - mean(base);
    return { n_common: n, n_scored: n, alerts: [], is_regression: delta > werThreshold, wer: { mean_delta: delta, threshold: werThreshold } };
  }
  async parseResume(file: Buffer, filename: string): Promise<ResumeParse> {
    const ext = filename.toLowerCase().split(".").pop();
    if (!["pdf", "txt", "md"].includes(ext ?? "")) throw new HttpError(415, "Only .pdf, .txt or .md resumes are supported");
    const text = file.toString("utf8");
    const skills = SKILLS.filter((s) => text.toLowerCase().includes(s.toLowerCase()));
    const project = text.split("\n").find((l) => /built|improved|implemented/i.test(l)) ?? "";
    return {
      text,
      skills,
      summary: text.slice(0, 200),
      projects: project ? [project] : [],
      experience: [],
      education: [],
      achievements: [],
      claims: project ? [{ claim_type: "project", title: project.slice(0, 40), claim_text: project, technologies: skills.slice(0, 3), quantified_impact: (project.match(/\d+%/) ?? [""])[0] }] : [],
    };
  }
  async extractSkills(text: string) {
    return SKILLS.filter((s) => text.toLowerCase().includes(s.toLowerCase()));
  }
  async analyzeJd(jdText: string, resumeSkills: string[]): Promise<JdAnalysis> {
    const extracted = await this.extractSkills(jdText);
    const matched = extracted.filter((s) => resumeSkills.includes(s));
    return {
      analysis_mode: "heuristic_fallback",
      extracted_skills: extracted,
      key_requirements: extracted.map((s) => `Experience with ${s}`),
      matched_skills: matched,
      missing_skills: extracted.filter((s) => !matched.includes(s)),
      match_score: extracted.length ? Math.round((matched.length / extracted.length) * 1000) / 10 : 0,
      analysis_summary: `Matched ${matched.length}/${extracted.length}`,
    };
  }
  async simpleQuestions(): Promise<Json> {
    throw new HttpError(503, "Groq is not configured");
  }
  async sessionQuestions(req: SessionQuestionsReq): Promise<SessionQuestionsRes> {
    this.log("sessionQuestions", req);
    const qs = req.modes.flatMap((m, mi) =>
      Array.from({ length: m.count }, (_, i) => ({
        question: `[${m.mode}] Question ${mi + 1}.${i + 1} for ${req.target_role}${req.claims[0] ? ` about ${req.claims[0].title}` : ""}`,
        topic: req.focus_topics[0] ?? (m.mode === "hr" ? "Behavioral" : "PostgreSQL"),
        difficulty: req.difficulty,
        grounded_in: req.claims[0] ? "resume claim" : "question bank",
        interview_mode: m.mode,
        expected_concepts: ["storage overhead", "write amplification"],
      }))
    );
    return { questions: qs, mode: "question_bank_fallback", prompt_version: req.prompt.version };
  }
  async evaluate(req: EvaluateReq): Promise<Evaluation> {
    this.log("evaluate", req);
    const a = req.answer_text.toLowerCase();
    const present = req.expected_concepts.filter((c) => a.includes(c.toLowerCase()));
    const missing = req.expected_concepts.filter((c) => !present.includes(c));
    const tech = Math.min(100, 40 + present.length * 25 + Math.min(20, words(a).length));
    const keys = ["technical_correctness", "relevance", "completeness", "conceptual_understanding", "logical_reasoning", "problem_solving", "explanation_quality", "communication_clarity"];
    return {
      technical_score: tech,
      communication_score: 70,
      overall_score: Math.round((tech * 0.7 + 70 * 0.3) * 10) / 10,
      rubric_scores: Object.fromEntries(keys.map((k) => [k, Math.round(tech / 10)])),
      correct_concepts: present,
      missing_concepts: missing,
      incorrect_statements: [],
      explanation_gap: missing.length ? `Did not cover ${missing.join(", ")}.` : "",
      transcript_evidence: req.answer_text ? [req.answer_text.split(/[.!?]/)[0].trim()].filter(Boolean) : [],
      suggested_answer: "Explain lookup speed-up, storage overhead and write cost.",
      feedback: "fake feedback",
      followup_question: req.allow_followup && missing.length ? `Can you elaborate on ${missing[0]}?` : null,
      evaluation_mode: "heuristic_fallback",
      prompt_version: req.prompt.version,
      model_identifier: "deterministic_rubric_v2",
    };
  }
  async report(req: ReportReq): Promise<Report> {
    return {
      report_summary: `Report for ${req.title}: ${req.turns.length} answered turns.`,
      strengths: ["Clear structure"],
      improvements: ["Cover trade-offs"],
      recommended_topics: ["PostgreSQL"],
      skill_scores: { PostgreSQL: 70 },
      evaluation_mode: "heuristic_fallback",
      prompt_version: req.prompt.version,
    };
  }
  async qaChecks(req: QaChecksReq): Promise<QaChecksRes> {
    const texts = req.questions.map((q) => q.question.toLowerCase());
    const checks = {
      valid_schema: req.valid_schema,
      no_duplicates: texts.length > 0 && new Set(texts).size === texts.length,
      mode_followed: req.modes.every((m) => req.questions.some((q) => q.interview_mode === m.mode)),
      consistent_evaluation: req.evaluation.technical_score === req.evaluation_repeat.technical_score,
    };
    return { checks, diagnostics: { fake: true } };
  }
}
