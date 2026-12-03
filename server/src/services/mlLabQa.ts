/** Interviewer QA suite (ported from backend/app/api/routers/ml_lab.py). */
import { eq } from "drizzle-orm";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { db } from "../db/client.js";
import { interviewerQaTests, promptVersions, questionBank } from "../db/schema/index.js";
import { audit } from "../lib/audit.js";
import { HttpError, round } from "../lib/http.js";
import { ai, type BankItem, type EvaluateReq, type Evaluation, type GeneratedQuestion, type QaChecksRes } from "./aiClient.js";
import { errText } from "./mlLabAsr.js";
import { activePrompt } from "./prompts.js";

export const QA_MODES = [
  { mode: "technical", count: 2, duration_minutes: 10 },
  { mode: "system_design", count: 1, duration_minutes: 5 },
  { mode: "resume_based", count: 1, duration_minutes: 5 },
];

export const QaRunIn = z.object({
  prompt_version_id: z.number().int().nullable().optional().default(null),
  target_role: z.string().default("Backend & Speech ML Engineer"),
  resume_text: z.string().default("Built FastAPI services with PostgreSQL indexing and Whisper ASR pipelines."),
  jd_text: z.string().default("Seeking Backend Engineer experienced in FastAPI, PostgreSQL, Docker, and System Design."),
  sample_answer: z
    .string()
    .default(
      "A PostgreSQL B-tree index speeds up SELECT lookups, while adding storage overhead and slower INSERT and UPDATE writes."
    ),
});
export type QaRunBody = z.infer<typeof QaRunIn>;

/**
 * Checks Python's `_evaluate_qa_checks` produces for an empty run (no questions, no evaluation).
 * Only used if the AI service cannot even compute the checks, so a failed run is still recorded instead of a 500.
 */
const EMPTY_RUN_CHECKS: Record<string, boolean> = {
  valid_schema: false,
  no_duplicates: false,
  resume_relevant: false,
  jd_relevant: false,
  mode_followed: false,
  difficulty_appropriate: false,
  no_invented_skills: true,
  evidence_supported: false,
  no_false_missing_concepts: true,
  context_retained: true,
  consistent_evaluation: false,
};

type QaRow = typeof interviewerQaTests.$inferSelect;

/** Reliability aggregates over the latest runs (rate over the runs that contain each check key). */
export function reliability(rows: QaRow[]) {
  const n = rows.length;
  if (n === 0) {
    return {
      total_runs: 0,
      pass_rate: null,
      duplicate_question_rate: null,
      invalid_response_rate: null,
      unsupported_feedback_rate: null,
      context_retention_failure_rate: null,
      invented_skill_rate: null,
      false_missing_concept_rate: null,
      evaluation_consistency_rate: null,
      avg_latency_ms: null,
    };
  }
  const rateFailed = (key: string): number | null => {
    const applicable = rows.filter((r) => key in (r.checks ?? {}));
    if (!applicable.length) return null;
    return round((applicable.filter((r) => !r.checks[key]).length / applicable.length) * 100, 1);
  };
  const consistencyFail = rateFailed("consistent_evaluation");
  return {
    total_runs: n,
    pass_rate: round((rows.filter((r) => r.passed).length / n) * 100, 1),
    duplicate_question_rate: rateFailed("no_duplicates"),
    invalid_response_rate: rateFailed("valid_schema"),
    unsupported_feedback_rate: rateFailed("evidence_supported"),
    context_retention_failure_rate: rateFailed("context_retained"),
    invented_skill_rate: rateFailed("no_invented_skills"),
    false_missing_concept_rate: rateFailed("no_false_missing_concepts"),
    evaluation_consistency_rate: consistencyFail === null ? null : round(100 - consistencyFail, 1),
    avg_latency_ms: round(rows.reduce((s, r) => s + r.latencyMs, 0) / n, 1),
  };
}

export const qaRunDict = (r: QaRow) => ({
  id: r.id,
  prompt_version_id: r.promptVersionId,
  test_name: r.testName,
  checks: r.checks,
  passed: r.passed,
  latency_ms: r.latencyMs,
  failure_reason: r.failureReason,
  generated_output: r.generatedOutput,
  created_at: r.createdAt.toISOString(),
});

async function loadBank(): Promise<BankItem[]> {
  const rows = await db().select().from(questionBank).orderBy(questionBank.id);
  return rows.map((q) => ({
    topic: q.topic,
    difficulty: q.difficulty,
    category: q.category,
    question_text: q.questionText,
    expected_points: (q.expectedPoints ?? []).map(String),
    tags: q.tags ?? [],
  }));
}

/** Execute live quality checks against question generation + answer evaluation; every check comes from this run's output. */
export async function runQaSuite(body: QaRunBody, userId: number): Promise<QaRow> {
  let pv: typeof promptVersions.$inferSelect | undefined;
  if (body.prompt_version_id !== null && body.prompt_version_id !== undefined) {
    if (body.prompt_version_id > 2147483647) throw new HttpError(404, "Prompt version not found");
    [pv] = await db().select().from(promptVersions).where(eq(promptVersions.id, body.prompt_version_id)).limit(1);
    if (!pv) throw new HttpError(404, "Prompt version not found");
  }

  const t0 = performance.now();
  let failureReason = "";
  let qs: GeneratedQuestion[] = [];
  let ev: Partial<Evaluation> = {};
  let evRepeat: Partial<Evaluation> = {};
  let qMode = "error";
  let validSchema = false;
  try {
    // The override applies only to its own family (activePrompt ignores it for the other family).
    const [qPrompt, ePrompt, bank] = await Promise.all([
      activePrompt("question_generation", pv?.id),
      activePrompt("answer_evaluation", pv?.id),
      loadBank(),
    ]);
    const gen = await ai().sessionQuestions({
      target_role: body.target_role,
      difficulty: "intermediate",
      n: QA_MODES.reduce((s, m) => s + m.count, 0),
      resume_text: body.resume_text,
      jd_text: body.jd_text,
      focus_topics: [],
      modes: QA_MODES,
      persona: "structured_panel",
      language: "English",
      claims: [],
      question_bank: bank,
      prompt: qPrompt,
    });
    qs = gen.questions ?? [];
    qMode = gen.mode;
    const question = qs[0]?.question ?? "What is an index in PostgreSQL?";
    // Seed concepts from the generated question, else from the matching bank item (as the Python evaluator did).
    let expected = (qs[0]?.expected_concepts ?? []).map(String);
    if (!expected.length) expected = bank.find((b) => b.question_text === question)?.expected_points ?? [];
    const evalReq: EvaluateReq = {
      question,
      topic: qs[0]?.topic ?? "PostgreSQL",
      answer_text: body.sample_answer,
      speech_metrics: { speaking_rate_wpm: 135.0, filler_count: 0, avg_pause_s: 0.4, audio_quality_status: "good" },
      interview_mode: "technical",
      expected_concepts: expected,
      resume_summary: body.resume_text,
      jd_summary: body.jd_text,
      allow_followup: true,
      prompt: ePrompt,
    };
    ev = await ai().evaluate(evalReq);
    evRepeat = await ai().evaluate(evalReq); // repeated identical run -> consistency
    const rubric = ev.rubric_scores;
    validSchema = qs.length > 0 && !!rubric && typeof rubric === "object" && !Array.isArray(rubric) && Object.keys(rubric).length === 8;
  } catch (e) {
    validSchema = false;
    failureReason = errText(e).slice(0, 500);
  }
  const latencyMs = round(performance.now() - t0, 2);

  let qa: QaChecksRes;
  try {
    qa = await ai().qaChecks({
      target_role: body.target_role,
      resume_text: body.resume_text,
      jd_text: body.jd_text,
      sample_answer: body.sample_answer,
      modes: QA_MODES,
      questions: qs,
      evaluation: ev,
      evaluation_repeat: evRepeat,
      valid_schema: validSchema,
    });
  } catch (e) {
    qa = { checks: { ...EMPTY_RUN_CHECKS, valid_schema: validSchema }, diagnostics: { checks_error: errText(e).slice(0, 500) } };
    if (!failureReason) failureReason = `Quality checks unavailable: ${errText(e)}`.slice(0, 500);
  }
  const checks = qa.checks;
  const passed = Object.values(checks).every(Boolean);
  if (!passed && !failureReason) {
    failureReason = "Failed checks: " + Object.entries(checks).filter(([, v]) => !v).map(([k]) => k).join(", ");
  }

  return db().transaction(async (tx) => {
    const [rec] = await tx
      .insert(interviewerQaTests)
      .values({
        promptVersionId: pv?.id ?? null,
        testName: `QA Suite (${qMode}/${ev.evaluation_mode ?? "n/a"})`.slice(0, 160),
        inputPayload: {
          target_role: body.target_role,
          resume_text: body.resume_text,
          jd_text: body.jd_text,
          sample_answer: body.sample_answer,
          modes: QA_MODES,
          prompt: pv ? `${pv.name}@${pv.version}` : "active",
        },
        generatedOutput: {
          questions: qs.slice(0, 6),
          question_generation_mode: qMode,
          evaluation_mode: ev.evaluation_mode ?? null,
          model_identifier: ev.model_identifier ?? null,
          rubric_scores: ev.rubric_scores ?? null,
          technical_score: ev.technical_score ?? null,
          technical_score_repeat: evRepeat.technical_score ?? null,
          missing_concepts: ev.missing_concepts ?? null,
          transcript_evidence: ev.transcript_evidence ?? null,
          diagnostics: qa.diagnostics,
        },
        checks,
        passed,
        latencyMs,
        failureReason,
        executedBy: userId,
      })
      .returning();
    await audit(userId, "interviewer_qa_run", `qa_test:${rec.id}`, `passed=${passed ? "True" : "False"}`, tx);
    return rec;
  });
}
