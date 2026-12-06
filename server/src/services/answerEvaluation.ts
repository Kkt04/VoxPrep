/**
 * Per-answer evaluation for mock interview turns (LLM-as-a-judge, run by the AI service).
 *
 * - Every turn is evaluated on its own question; follow-ups carry their parent question and previous answer as
 *   context only.
 * - The judge response is validated with Zod; anything malformed counts as a failure.
 * - A failure never produces a score: the answer is saved with evaluation_status "failed" and can be retried.
 * - Resume context is sent only for resume-grounded questions, and only as the short parsed summary.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client.js";
import { interviewTurns, jobDescriptions, questionBank, resumeDocuments } from "../db/schema/index.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { ai, type EvaluateReq, type Evaluation, type Json } from "./aiClient.js";
import type { SessionRow, TurnRow } from "./interviewService.js";
import { redactContacts } from "../lib/redact.js";
import { activePrompt } from "./prompts.js";

const score = z.number().min(0).max(100);
export const EvaluationSchema = z.object({
  technical_score: score,
  communication_score: score,
  overall_score: score,
  rubric_scores: z.record(z.string(), z.number().min(0).max(10)),
  correct_concepts: z.array(z.string()).default([]),
  missing_concepts: z.array(z.string()).default([]),
  incorrect_statements: z.array(z.string()).default([]),
  explanation_gap: z.string().default(""),
  transcript_evidence: z.array(z.string()).default([]),
  suggested_answer: z.string().default(""),
  feedback: z.string().min(1),
  followup_question: z.string().nullable().default(null),
  evaluation_mode: z.string().min(1),
  prompt_version: z.string().default(""),
  model_identifier: z.string().default(""),
  evaluation_details: z.record(z.string(), z.unknown()).default({}),
});

export type EvalOutcome = { ok: true; ev: Evaluation } | { ok: false; error: string };

const RESUME_GROUNDED_MODES = new Set(["resume_based", "project_deep_dive"]);

/** Build the judge request for one turn from the DB (question, expected concepts, parent, JD, resume summary). */
export async function buildEvaluateRequest(
  turn: TurnRow,
  session: SessionRow,
  answer: string,
  speech: Json,
  allowFollowup: boolean
): Promise<EvaluateReq> {
  const [bankItem] = await db()
    .select({ expectedPoints: questionBank.expectedPoints, category: questionBank.category, referenceAnswer: questionBank.expectedAnswer })
    .from(questionBank)
    .where(eq(questionBank.questionText, turn.questionText))
    .limit(1);
  let expected = [...(turn.expectedConcepts ?? [])];
  if (!expected.length && bankItem?.expectedPoints?.length) expected = bankItem.expectedPoints.map(String);
  if (turn.interviewMode === "hr" && !expected.length) {
    expected = ["situation context", "task ownership", "concrete action", "measurable result"];
  }

  let parentQuestion = "";
  let parentAnswer = "";
  if (turn.parentTurnId) {
    const [parent] = await db()
      .select({ q: interviewTurns.questionText, a: interviewTurns.answerText })
      .from(interviewTurns)
      .where(and(eq(interviewTurns.id, turn.parentTurnId), eq(interviewTurns.sessionId, session.id)))
      .limit(1);
    parentQuestion = parent?.q ?? "";
    parentAnswer = parent?.a ?? "";
  }

  const [jd] = session.jobDescriptionId
    ? await db().select().from(jobDescriptions).where(eq(jobDescriptions.id, session.jobDescriptionId)).limit(1)
    : [];
  const jdRequirements = jd
    ? [jd.title && `Role: ${jd.title}${jd.company ? ` at ${jd.company}` : ""}`, jd.keyRequirements?.length && `Requirements: ${jd.keyRequirements.slice(0, 10).join("; ")}`, jd.extractedSkills?.length && `Skills: ${jd.extractedSkills.slice(0, 20).join(", ")}`]
        .filter(Boolean)
        .join(". ")
    : "";

  const resumeGrounded = RESUME_GROUNDED_MODES.has(turn.interviewMode) || (turn.groundedIn ?? "").startsWith("Resume claim");
  let resumeContext = "";
  if (resumeGrounded && session.resumeId) {
    const [resume] = await db().select({ summary: resumeDocuments.summary }).from(resumeDocuments).where(eq(resumeDocuments.id, session.resumeId)).limit(1);
    resumeContext = redactContacts(resume?.summary ?? "").slice(0, 1200);
  }

  return {
    question: turn.questionText,
    topic: turn.topic,
    answer_text: answer,
    speech_metrics: speech,
    interview_mode: turn.interviewMode,
    expected_concepts: expected,
    resume_summary: resumeContext,
    jd_summary: "",
    reference_answer: bankItem?.referenceAnswer ?? "",
    allow_followup: allowFollowup,
    prompt: await activePrompt("answer_evaluation"),
    difficulty: turn.difficulty,
    category: bankItem?.category ?? "",
    jd_requirements: jdRequirements,
    parent_question: parentQuestion,
    parent_answer: parentAnswer,
  };
}

/** Run the judge. Returns a validated evaluation, or the reason it failed (never a default score). */
export async function runEvaluation(req: EvaluateReq, ctx: { sessionId: number; turnId: number }): Promise<EvalOutcome> {
  try {
    const raw = await ai().evaluate(req);
    const parsed = EvaluationSchema.safeParse(raw);
    if (!parsed.success) {
      logger.warn({ event: "evaluation_invalid", ...ctx, issues: parsed.error.issues.slice(0, 3) }, "Evaluation response failed validation");
      return { ok: false, error: "The evaluator returned an incomplete result. Your answer is saved; retry the evaluation." };
    }
    return { ok: true, ev: parsed.data as Evaluation };
  } catch (e) {
    if (e instanceof HttpError && (e.status === 422 || e.status === 400)) throw e; // input problem: surface it
    const msg = e instanceof HttpError ? e.message : (e as Error)?.message ?? String(e);
    logger.warn({ event: "evaluation_failed", ...ctx, err: msg.slice(0, 300) }, "Answer evaluation failed");
    return {
      ok: false,
      error: "The answer could not be evaluated right now (the AI evaluator is unavailable or rate-limited). Your answer is saved; retry the evaluation.",
    };
  }
}

/** Column values for a turn after an evaluation attempt. */
export function evaluationColumns(outcome: EvalOutcome) {
  if (!outcome.ok) {
    return {
      technicalScore: null,
      communicationScore: null,
      overallScore: null,
      evaluationMode: "failed",
      evaluationStatus: "failed",
      evaluationError: outcome.error.slice(0, 500),
      evaluatedAt: null,
    };
  }
  const ev = outcome.ev;
  return {
    technicalScore: ev.technical_score,
    communicationScore: ev.communication_score,
    overallScore: ev.overall_score,
    rubricScores: ev.rubric_scores,
    correctConcepts: ev.correct_concepts,
    missingConcepts: ev.missing_concepts,
    incorrectStatements: ev.incorrect_statements,
    explanationGap: ev.explanation_gap,
    transcriptEvidence: ev.transcript_evidence,
    suggestedAnswer: ev.suggested_answer,
    feedback: ev.feedback,
    promptVersion: String(ev.prompt_version || "").slice(0, 40),
    modelIdentifier: String(ev.model_identifier || "").slice(0, 80),
    evaluationMode: String(ev.evaluation_mode).slice(0, 40),
    evaluationStatus: "evaluated",
    evaluationError: "",
    evaluationDetails: (ev.evaluation_details ?? {}) as Record<string, unknown>,
    evaluatedAt: new Date(),
  };
}

/**
 * Session aggregate (documented scoring policy):
 * - Only turns with evaluation_status "evaluated" count. Pending, failed and unanswered turns are excluded and
 *   reported separately; they are never counted as zero.
 * - Main questions weigh 1.0, follow-ups 0.5 (a follow-up probes the same topic as its parent).
 * - Scores are weighted means, rounded to 0.1.
 */
export function aggregateSession(turns: TurnRow[]) {
  const evaluated = turns.filter((t) => t.evaluationStatus === "evaluated" && t.overallScore !== null);
  const w = (t: TurnRow) => (t.isFollowup ? 0.5 : 1);
  const totalW = evaluated.reduce((a, t) => a + w(t), 0);
  const mean = (k: "technicalScore" | "communicationScore" | "overallScore") =>
    totalW ? Math.round((evaluated.reduce((a, t) => a + w(t) * Number(t[k] ?? 0), 0) / totalW) * 10) / 10 : null;
  return {
    evaluated,
    technical: mean("technicalScore"),
    communication: mean("communicationScore"),
    overall: mean("overallScore"),
    counts: {
      evaluated: evaluated.length,
      failed: turns.filter((t) => t.evaluationStatus === "failed").length,
      unanswered: turns.filter((t) => t.answeredAt === null).length,
    },
  };
}
