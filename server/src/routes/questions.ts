/**
 * Question bank + candidate practice.
 *
 * Permissions (enforced here, not only in the UI):
 *  - Everyone signed in can browse active questions and practise them.
 *  - Candidates never see archived questions, and only see a question's expected concepts / model answer after
 *    they have submitted at least one attempt at it.
 *  - Only admins create, edit, archive, restore or delete questions. Reviewers can read everything (including
 *    archived items and usage stats) but cannot change the bank.
 */
import { extname } from "node:path";
import { and, asc, avg, count, desc, eq, ilike, inArray, isNotNull, isNull, notInArray, or, type SQL } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { upload } from "../createApp.js";
import { db } from "../db/client.js";
import { practiceAttempts, questionBank } from "../db/schema/index.js";
import { audit } from "../lib/audit.js";
import { isStaff, me, requireAuth, requireRoles, type AuthUser } from "../lib/auth.js";
import { ah, HttpError, intParam, iso, parse, round } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { checkSize } from "../lib/storage.js";
import { ai, type Json } from "../services/aiClient.js";
import { registeredAsrConfig } from "../services/interviewService.js";
import { capabilities } from "../services/liveInterview.js";
import { buildPerformance } from "../services/performance.js";
import { activePrompt } from "../services/prompts.js";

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
const AUDIO_EXT = new Set([".wav", ".flac", ".mp3", ".webm", ".ogg", ".m4a"]);

type QbRow = typeof questionBank.$inferSelect;
type AttemptRow = typeof practiceAttempts.$inferSelect;

const strList = z.array(z.string().max(300)).max(30).default([]);
const QuestionIn = z.object({
  topic: z.string().trim().min(2).max(120),
  difficulty: z.enum(QB_DIFFICULTIES).default("intermediate"),
  category: z.enum(QB_CATEGORIES).default("technical"),
  question_text: z.string().trim().min(10).max(2000),
  expected_points: strList,
  expected_answer: z.string().max(6000).default(""),
  tags: strList,
});
// No defaults here: an omitted field must stay unchanged (QuestionIn.partial() would keep the defaults).
const QuestionPatch = z.object({
  topic: z.string().trim().min(2).max(120).optional(),
  difficulty: z.enum(QB_DIFFICULTIES).optional(),
  category: z.enum(QB_CATEGORIES).optional(),
  question_text: z.string().trim().min(10).max(2000).optional(),
  expected_points: z.array(z.string().max(300)).max(30).optional(),
  expected_answer: z.string().max(6000).optional(),
  tags: z.array(z.string().max(300)).max(30).optional(),
});
const ListQuery = z.object({
  topic: z.string().optional(),
  difficulty: z.string().optional(),
  category: z.string().optional(),
  q: z.string().optional(),
  /** active (default) | archived | all; non-admin/reviewer callers always get active. */
  status: z.enum(["active", "archived", "all"]).default("active"),
  /** attempted | not_attempted (candidate's own attempts) */
  practice: z.enum(["attempted", "not_attempted"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
});
const AttemptIn = z.object({
  answer_text: z.string().max(8000).default(""),
  client_transcript: z.string().max(8000).default(""),
  duration_s: z.coerce.number().min(0).max(3600).optional(),
});

const clean = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

function questionDict(q: QbRow, reveal: boolean, stats?: QuestionStats, mine?: MyStats) {
  return {
    id: q.id,
    topic: q.topic,
    difficulty: q.difficulty,
    category: q.category,
    question_text: q.questionText,
    tags: q.tags,
    source: q.source,
    archived: q.archivedAt !== null,
    archived_at: iso(q.archivedAt),
    created_at: iso(q.createdAt),
    updated_at: iso(q.updatedAt),
    // Hidden from candidates until they have answered at least once.
    concepts_hidden: !reveal,
    expected_points: reveal ? q.expectedPoints : [],
    expected_answer: reveal ? q.expectedAnswer : "",
    concept_count: q.expectedPoints.length,
    ...(stats ? { usage: stats } : {}),
    ...(mine ? { my_practice: mine } : {}),
  };
}

export function attemptDict(a: AttemptRow) {
  return {
    id: a.id,
    question_id: a.questionId,
    answer_text: a.answerText,
    source: a.source,
    overall_score: a.overallScore,
    technical_score: a.technicalScore,
    communication_score: a.communicationScore,
    rubric_scores: a.rubricScores,
    correct_concepts: a.correctConcepts,
    missing_concepts: a.missingConcepts,
    incorrect_statements: a.incorrectStatements,
    feedback: a.feedback,
    suggested_answer: a.suggestedAnswer,
    evaluation_mode: a.evaluationMode,
    duration_s: a.durationS,
    created_at: iso(a.createdAt),
  };
}

interface QuestionStats {
  attempts: number;
  candidates: number;
  avg_score: number | null;
}
interface MyStats {
  attempts: number;
  best_score: number | null;
  latest_score: number | null;
  last_attempt_at: string | null;
}

async function usageStats(ids: number[]): Promise<Map<number, QuestionStats>> {
  const out = new Map<number, QuestionStats>();
  if (!ids.length) return out;
  const rows = await db()
    .select({
      qid: practiceAttempts.questionId,
      n: count(),
      avg: avg(practiceAttempts.overallScore),
    })
    .from(practiceAttempts)
    .where(inArray(practiceAttempts.questionId, ids))
    .groupBy(practiceAttempts.questionId);
  // distinct candidate counts (separate query keeps the SQL simple and portable)
  const distinct = await db()
    .selectDistinct({ qid: practiceAttempts.questionId, uid: practiceAttempts.userId })
    .from(practiceAttempts)
    .where(inArray(practiceAttempts.questionId, ids));
  const per = new Map<number, number>();
  for (const d of distinct) per.set(d.qid, (per.get(d.qid) ?? 0) + 1);
  for (const r of rows) {
    out.set(r.qid, { attempts: Number(r.n), candidates: per.get(r.qid) ?? 0, avg_score: r.avg === null ? null : round(Number(r.avg)) });
  }
  for (const id of ids) if (!out.has(id)) out.set(id, { attempts: 0, candidates: 0, avg_score: null });
  return out;
}

async function myStats(userId: number, ids: number[]): Promise<Map<number, MyStats>> {
  const out = new Map<number, MyStats>();
  if (!ids.length) return out;
  const rows = await db()
    .select()
    .from(practiceAttempts)
    .where(and(eq(practiceAttempts.userId, userId), inArray(practiceAttempts.questionId, ids)))
    .orderBy(asc(practiceAttempts.createdAt), asc(practiceAttempts.id));
  for (const a of rows) {
    const cur = out.get(a.questionId) ?? { attempts: 0, best_score: null, latest_score: null, last_attempt_at: null };
    cur.attempts += 1;
    cur.best_score = cur.best_score === null ? a.overallScore : Math.max(cur.best_score, a.overallScore);
    cur.latest_score = a.overallScore;
    cur.last_attempt_at = iso(a.createdAt);
    out.set(a.questionId, cur);
  }
  return out;
}

async function getQuestion(user: AuthUser, id: number): Promise<QbRow> {
  const [q] = await db().select().from(questionBank).where(eq(questionBank.id, id)).limit(1);
  // Archived questions are invisible to candidates.
  if (!q || (q.archivedAt && !isStaff(user))) throw new HttpError(404, "Question not found");
  return q;
}

async function hasAttempted(userId: number, questionId: number) {
  const [row] = await db()
    .select({ id: practiceAttempts.id })
    .from(practiceAttempts)
    .where(and(eq(practiceAttempts.userId, userId), eq(practiceAttempts.questionId, questionId)))
    .limit(1);
  return !!row;
}

const clamp = (v: unknown) => Math.max(0, Math.min(100, round(Number(v) || 0)));

export function questionsRouter(): Router {
  const r = Router();
  r.use(requireAuth);
  const adminOnly = requireRoles("admin");

  r.get(
    "/question-bank",
    ah(async (req, res) => {
      const user = me(req);
      const qp = parse(ListQuery, req.query);
      const staff = isStaff(user);
      const conds: SQL[] = [];
      const status = staff ? qp.status : "active";
      if (status === "active") conds.push(isNull(questionBank.archivedAt));
      if (status === "archived") conds.push(isNotNull(questionBank.archivedAt));
      if (qp.topic) conds.push(ilike(questionBank.topic, `%${qp.topic}%`));
      if (qp.difficulty) conds.push(eq(questionBank.difficulty, qp.difficulty));
      if (qp.category) conds.push(eq(questionBank.category, qp.category));
      if (qp.q) conds.push(or(ilike(questionBank.questionText, `%${qp.q}%`), ilike(questionBank.topic, `%${qp.q}%`))!);
      if (qp.practice) {
        const ids = (
          await db().selectDistinct({ id: practiceAttempts.questionId }).from(practiceAttempts).where(eq(practiceAttempts.userId, user.id))
        ).map((m) => m.id);
        if (qp.practice === "attempted") conds.push(ids.length ? inArray(questionBank.id, ids) : eq(questionBank.id, -1));
        else if (ids.length) conds.push(notInArray(questionBank.id, ids));
      }
      const where = conds.length ? and(...conds) : undefined;
      const [{ total }] = await db().select({ total: count() }).from(questionBank).where(where);
      const rows = await db()
        .select()
        .from(questionBank)
        .where(where)
        .orderBy(desc(questionBank.id))
        .offset((qp.page - 1) * qp.page_size)
        .limit(qp.page_size);
      const ids = rows.map((q) => q.id);
      const mine = await myStats(user.id, ids);
      const stats = staff ? await usageStats(ids) : undefined;
      const topics = await db()
        .selectDistinct({ topic: questionBank.topic })
        .from(questionBank)
        .where(staff ? undefined : isNull(questionBank.archivedAt))
        .orderBy(asc(questionBank.topic));
      res.json({
        items: rows.map((q) => questionDict(q, staff || (mine.get(q.id)?.attempts ?? 0) > 0, stats?.get(q.id), mine.get(q.id))),
        total: Number(total),
        page: qp.page,
        page_size: qp.page_size,
        topics: topics.map((t) => t.topic),
        can_manage: user.role === "admin",
      });
    })
  );

  /** The caller's own performance across interviews and practice (same builder staff use). */
  r.get(
    "/performance",
    ah(async (req, res) => {
      res.json(await buildPerformance(me(req).id));
    })
  );

  /** The caller's own practice summary: totals, per-topic and recent attempts. */
  r.get(
    "/question-bank/practice/summary",
    ah(async (req, res) => {
      const user = me(req);
      const rows = await db()
        .select({ a: practiceAttempts, topic: questionBank.topic, text: questionBank.questionText, difficulty: questionBank.difficulty })
        .from(practiceAttempts)
        .innerJoin(questionBank, eq(questionBank.id, practiceAttempts.questionId))
        .where(eq(practiceAttempts.userId, user.id))
        .orderBy(desc(practiceAttempts.createdAt), desc(practiceAttempts.id));
      const topics = new Map<string, { attempts: number; sum: number }>();
      for (const r of rows) {
        const t = topics.get(r.topic) ?? { attempts: 0, sum: 0 };
        t.attempts += 1;
        t.sum += r.a.overallScore;
        topics.set(r.topic, t);
      }
      const questionsAttempted = new Set(rows.map((r) => r.a.questionId)).size;
      res.json({
        total_attempts: rows.length,
        questions_attempted: questionsAttempted,
        avg_score: rows.length ? round(rows.reduce((s, r) => s + r.a.overallScore, 0) / rows.length) : null,
        topics: [...topics.entries()]
          .map(([topic, t]) => ({ topic, attempts: t.attempts, avg_score: round(t.sum / t.attempts) }))
          .sort((a, b) => b.avg_score - a.avg_score),
        recent: rows.slice(0, 10).map((r) => ({ ...attemptDict(r.a), topic: r.topic, question_text: r.text, difficulty: r.difficulty })),
      });
    })
  );

  r.get(
    "/question-bank/:qid",
    ah(async (req, res) => {
      const user = me(req);
      const q = await getQuestion(user, intParam(req.params.qid, "question_id"));
      const mine = await myStats(user.id, [q.id]);
      const staff = isStaff(user);
      res.json(questionDict(q, staff || (mine.get(q.id)?.attempts ?? 0) > 0, staff ? (await usageStats([q.id])).get(q.id) : undefined, mine.get(q.id)));
    })
  );

  r.get(
    "/question-bank/:qid/attempts",
    ah(async (req, res) => {
      const user = me(req);
      const q = await getQuestion(user, intParam(req.params.qid, "question_id"));
      const rows = await db()
        .select()
        .from(practiceAttempts)
        .where(and(eq(practiceAttempts.userId, user.id), eq(practiceAttempts.questionId, q.id)))
        .orderBy(desc(practiceAttempts.createdAt), desc(practiceAttempts.id));
      res.json({ items: rows.map(attemptDict) });
    })
  );

  /**
   * Submit an answer. Typed (answer_text) or spoken (multipart `audio`): audio is transcribed on the server when a
   * server ASR provider is available, otherwise the browser caption (client_transcript) is used. The audio itself
   * is not stored.
   */
  r.post(
    "/question-bank/:qid/attempts",
    upload().single("audio"),
    ah(async (req, res) => {
      const user = me(req);
      const q = await getQuestion(user, intParam(req.params.qid, "question_id"));
      if (q.archivedAt) throw new HttpError(409, "This question is archived and cannot be practised");
      const body = parse(AttemptIn, req.body ?? {});
      let answer = body.answer_text.trim();
      let source: "typed" | "audio" = "typed";
      let asrNote = "";
      const file = req.file;
      if (!answer && file) {
        const ext = extname(file.originalname).toLowerCase();
        if (!AUDIO_EXT.has(ext)) throw new HttpError(415, `Unsupported audio format '${ext}'`);
        checkSize(file.buffer);
        source = "audio";
        const caps = await capabilities();
        if (caps.asr !== "browser") {
          try {
            const { cfg } = caps.asr === "faster_whisper" ? await registeredAsrConfig("faster_whisper") : { cfg: {} };
            const asr = await ai().transcribe(file.buffer, file.originalname || "answer.wav", caps.asr, cfg as Json, "en");
            answer = asr.text.trim();
          } catch (e) {
            asrNote = `Server transcription unavailable (${(e as Error)?.message ?? e}); used the browser caption.`;
          }
        }
        if (!answer) answer = body.client_transcript.trim();
      } else if (!answer && body.client_transcript.trim()) {
        answer = body.client_transcript.trim();
        source = "audio";
      }
      if (answer.split(/\s+/).filter(Boolean).length < 3) {
        throw new HttpError(422, "Your answer is too short to evaluate. Write or say at least a sentence.");
      }

      const ev = await ai().evaluate({
        question: q.questionText,
        topic: q.topic,
        answer_text: answer,
        speech_metrics: {},
        interview_mode: q.category === "behavioral" ? "hr" : "technical",
        expected_concepts: q.expectedPoints.map(String),
        reference_answer: q.expectedAnswer,
        resume_summary: "",
        jd_summary: "",
        allow_followup: false,
        prompt: await activePrompt("answer_evaluation"),
        difficulty: q.difficulty,
        category: q.category,
      });
      const [row] = await db()
        .insert(practiceAttempts)
        .values({
          userId: user.id,
          questionId: q.id,
          answerText: answer,
          source,
          overallScore: clamp(ev.overall_score),
          technicalScore: clamp(ev.technical_score),
          communicationScore: clamp(ev.communication_score),
          rubricScores: ev.rubric_scores ?? {},
          correctConcepts: (ev.correct_concepts ?? []).map(String),
          missingConcepts: (ev.missing_concepts ?? []).map(String),
          incorrectStatements: (ev.incorrect_statements ?? []).map(String),
          feedback: ev.feedback ?? "",
          suggestedAnswer: ev.suggested_answer ?? "",
          evaluationMode: String(ev.evaluation_mode ?? "unknown").slice(0, 40),
          modelIdentifier: String(ev.model_identifier ?? "").slice(0, 120),
          durationS: body.duration_s ?? null,
        })
        .returning();
      await audit(
        user.id,
        "practice_answer_submitted",
        `question:${q.id}`,
        `source=${source},score=${Math.round(row.overallScore)}`,
        undefined,
        {
          role: user.role,
          metadata: {
            attempt_id: row.id,
            source,
            overall_score: row.overallScore,
            evaluation_mode: row.evaluationMode,
          },
        }
      );
      logger.info(
        {
          event: "practice_attempt_submitted",
          questionId: q.id,
          attemptId: row.id,
          source,
          evaluationMode: row.evaluationMode,
        },
        "Practice answer evaluated and saved"
      );
      const mine = await myStats(user.id, [q.id]);
      res.status(201).json({
        attempt: attemptDict(row),
        // Revealed now that the candidate has answered.
        question: questionDict(q, true, undefined, mine.get(q.id)),
        explanation_gap: ev.explanation_gap ?? "",
        asr_note: asrNote,
      });
    })
  );

  // ---------- admin management ----------
  r.post(
    "/question-bank",
    adminOnly,
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(QuestionIn, req.body ?? {});
      const [item] = await db()
        .insert(questionBank)
        .values({
          topic: body.topic,
          difficulty: body.difficulty,
          category: body.category,
          questionText: body.question_text,
          expectedPoints: clean(body.expected_points),
          expectedAnswer: body.expected_answer.trim(),
          tags: clean(body.tags),
          source: "custom",
          createdBy: user.id,
        })
        .returning();
      await audit(user.id, "question_created", `question:${item.id}`, item.topic);
      res.status(201).json(questionDict(item, true));
    })
  );

  r.patch(
    "/question-bank/:qid",
    adminOnly,
    ah(async (req, res) => {
      const user = me(req);
      const id = intParam(req.params.qid, "question_id");
      const body = parse(QuestionPatch, req.body ?? {});
      const set: Partial<typeof questionBank.$inferInsert> = {};
      if (body.topic !== undefined) set.topic = body.topic;
      if (body.difficulty !== undefined) set.difficulty = body.difficulty;
      if (body.category !== undefined) set.category = body.category;
      if (body.question_text !== undefined) set.questionText = body.question_text;
      if (body.expected_points !== undefined) set.expectedPoints = clean(body.expected_points);
      if (body.expected_answer !== undefined) set.expectedAnswer = body.expected_answer.trim();
      if (body.tags !== undefined) set.tags = clean(body.tags);
      if (!Object.keys(set).length) throw new HttpError(422, "Nothing to update");
      const [item] = await db().update(questionBank).set(set).where(eq(questionBank.id, id)).returning();
      if (!item) throw new HttpError(404, "Question not found");
      await audit(user.id, "question_updated", `question:${id}`, Object.keys(set).join(","));
      res.json(questionDict(item, true));
    })
  );

  for (const [path, archived] of [
    ["archive", true],
    ["restore", false],
  ] as const) {
    r.post(
      `/question-bank/:qid/${path}`,
      adminOnly,
      ah(async (req, res) => {
        const user = me(req);
        const id = intParam(req.params.qid, "question_id");
        const [item] = await db()
          .update(questionBank)
          .set({ archivedAt: archived ? new Date() : null })
          .where(eq(questionBank.id, id))
          .returning();
        if (!item) throw new HttpError(404, "Question not found");
        await audit(user.id, archived ? "question_archived" : "question_restored", `question:${id}`, "");
        res.json(questionDict(item, true));
      })
    );
  }

  /** Hard delete only when nobody has practised it; otherwise archive (keeps candidates' history intact). */
  r.delete(
    "/question-bank/:qid",
    adminOnly,
    ah(async (req, res) => {
      const user = me(req);
      const id = intParam(req.params.qid, "question_id");
      const [{ n }] = await db().select({ n: count() }).from(practiceAttempts).where(eq(practiceAttempts.questionId, id));
      if (Number(n) > 0) throw new HttpError(409, "This question has practice attempts. Archive it instead so candidate history is kept.");
      const [gone] = await db().delete(questionBank).where(eq(questionBank.id, id)).returning({ id: questionBank.id });
      if (!gone) throw new HttpError(404, "Question not found");
      await audit(user.id, "question_deleted", `question:${id}`, "");
      res.json({ deleted: true });
    })
  );

  return r;
}

