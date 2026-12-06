/** /api/interviews/* — ported from backend/app/api/routers/interviews.py. */
import { extname } from "node:path";
import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { upload } from "../createApp.js";
import { db } from "../db/client.js";
import {
  interviewBookmarks,
  interviewNotes,
  interviewSessions,
  interviewTurns,
  jobDescriptions,
  questionBank,
  resumeClaims,
  resumeDocuments,
} from "../db/schema/index.js";
import { audit } from "../lib/audit.js";
import { me, requireAuth, requireRoles } from "../lib/auth.js";
import { ah, HttpError, intParam, iso, parse, round } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { checkSize, discardFile, safeName, saveUpload, sendStoredFile } from "../lib/storage.js";
import { ai, type Json, type SpeechAnalysis } from "../services/aiClient.js";
import {
  ALLOWED_AUDIO_EXT,
  getSessionFor,
  pyFloat,
  pyStr,
  registeredAsrConfig,
  RUBRIC_KEYS,
  sessionBase,
  sessionDetail,
  sessionTurns,
  storedAudio,
  turnDict,
  VALID_MODES,
  type TurnRow,
} from "../services/interviewService.js";
import { activePrompt } from "../services/prompts.js";
import { redactContacts } from "../lib/redact.js";
import { aggregateSession, buildEvaluateRequest, evaluationColumns, runEvaluation } from "../services/answerEvaluation.js";
import { config } from "../config.js";

const ModeSpecIn = z.object({
  mode: z.string().default("technical"),
  count: z.number().int().min(1).max(10).default(2),
  duration_minutes: z.number().int().min(1).max(60).default(10),
});
const CreateInterviewIn = z.object({
  title: z.string().max(200).default(""),
  target_role: z.string().min(2).max(140),
  difficulty: z.string().default("intermediate"),
  question_count: z.number().int().min(1).max(15).default(5),
  modes: z.array(ModeSpecIn).default([]),
  interviewer_persona: z.string().max(60).default("structured_panel"),
  interview_language: z.string().max(40).default("English"),
  planned_duration_minutes: z.number().int().min(5).max(120).default(20),
  resume_id: z.number().int().nullable().optional(),
  job_description_id: z.number().int().nullable().optional(),
  focus_topics: z.array(z.string()).default([]),
  selected_claim_ids: z.array(z.number().int()).default([]),
});
const NoteIn = z.object({
  turn_id: z.number().int(),
  timestamp_s: z.number().min(0).default(0),
  note_text: z.string().min(1).max(2000),
});
const BookmarkIn = z.object({
  turn_id: z.number().int(),
  label: z.string().max(120).default("Key Answer"),
  needs_revision: z.boolean().default(false),
});
const HumanReviewIn = z.object({
  human_review_score: z.number().min(0).max(100),
  human_review_comment: z.string().min(2).max(2000),
});

/** FastAPI/Pydantic bool form parsing. */
function formBool(v: unknown, fallback: boolean, name: string): boolean {
  if (v === undefined) return fallback;
  const s = String(v).trim().toLowerCase();
  if (["true", "1", "yes", "on", "t", "y"].includes(s)) return true;
  if (["false", "0", "no", "off", "f", "n"].includes(s)) return false;
  throw new HttpError(422, [{ loc: ["body", name], msg: "Input should be a valid boolean", type: "bool_parsing" }]);
}
const formStr = (v: unknown): string => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));

function queryInt(v: unknown, name: string, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (v === undefined) return fallback;
  const n = intParam(v, name);
  if (n < min || n > max) throw new HttpError(422, `${name} must be between ${min} and ${max}`);
  return n;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function interviewsRouter() {
  const r = Router();
  r.use(requireAuth);

  // ---------- list ----------
  r.get(
    "/",
    ah(async (req, res) => {
      const user = me(req);
      const q = req.query as Record<string, string | undefined>;
      const page = queryInt(q.page, "page", 1, 1);
      const pageSize = queryInt(q.page_size, "page_size", 15, 1, 100);
      const conds: SQL[] = [eq(interviewSessions.userId, user.id)];
      if (q.status) conds.push(eq(interviewSessions.status, q.status));
      if (q.difficulty) conds.push(eq(interviewSessions.difficulty, q.difficulty));
      if (q.q) conds.push(or(ilike(interviewSessions.title, `%${q.q}%`), ilike(interviewSessions.targetRole, `%${q.q}%`))!);
      const where = and(...conds);
      const sort = q.sort ?? "newest";
      const order =
        sort === "oldest"
          ? [asc(interviewSessions.startedAt), asc(interviewSessions.id)]
          : sort === "score_desc"
            ? [sql`${interviewSessions.overallScore} desc nulls last`, desc(interviewSessions.id)]
            : [desc(interviewSessions.startedAt), desc(interviewSessions.id)];
      const [{ n }] = await db().select({ n: count() }).from(interviewSessions).where(where);
      const rows = await db()
        .select()
        .from(interviewSessions)
        .where(where)
        .orderBy(...order)
        .offset((page - 1) * pageSize)
        .limit(pageSize);
      const turns = rows.length
        ? await db()
            .select({ sessionId: interviewTurns.sessionId, answeredAt: interviewTurns.answeredAt, audioPath: interviewTurns.audioPath })
            .from(interviewTurns)
            .where(inArray(interviewTurns.sessionId, rows.map((s) => s.id)))
        : [];
      res.json({
        items: rows.map((s) => sessionBase(s, turns.filter((t) => t.sessionId === s.id))),
        total: Number(n),
        page,
        page_size: pageSize,
      });
    })
  );

  // ---------- compare ----------
  r.get(
    "/compare",
    ah(async (req, res) => {
      const user = me(req);
      const a = intParam(req.query.session_a, "session_a");
      const b = intParam(req.query.session_b, "session_b");
      const sa = await getSessionFor(user, a);
      const sb = await getSessionFor(user, b);
      const agg = async (s: typeof sa) => {
        const answered = (await sessionTurns(s.id)).filter((t) => t.answeredAt !== null);
        const rubric: Record<string, number | null> = {};
        for (const k of RUBRIC_KEYS) {
          const vals = answered
            .filter((t) => t.rubricScores && typeof t.rubricScores === "object" && k in t.rubricScores)
            .map((t) => Number(t.rubricScores[k]));
          rubric[k] = vals.length ? round(avg(vals), 2) : null;
        }
        const wpms = answered.filter((t) => t.speakingRateWpm !== null).map((t) => Number(t.speakingRateWpm));
        const pauses = answered.filter((t) => t.avgPauseS !== null).map((t) => Number(t.avgPauseS));
        return {
          id: s.id,
          title: s.title,
          target_role: s.targetRole,
          rubric_version: s.rubricVersion,
          technical_score: s.technicalScore,
          communication_score: s.communicationScore,
          avg_wpm: wpms.length ? round(avg(wpms), 1) : null,
          total_fillers: answered.reduce((acc, t) => acc + (t.fillerCount ?? 0), 0),
          avg_pause_s: pauses.length ? round(avg(pauses), 2) : null,
          rubric_averages: rubric,
        };
      };
      const [aggA, aggB] = [await agg(sa), await agg(sb)];
      const compatible = sa.rubricVersion === sb.rubricVersion;
      const delta = (x: number | null, y: number | null) => (x !== null && y !== null ? round(y - x, 1) : null);
      res.json({
        session_a: aggA,
        session_b: aggB,
        rubric_compatible: compatible,
        compatibility_note: compatible
          ? ""
          : `Rubric versions differ (${sa.rubricVersion} vs ${sb.rubricVersion}); compare sub-dimensions carefully.`,
        deltas: {
          technical_score: delta(aggA.technical_score, aggB.technical_score),
          communication_score: delta(aggA.communication_score, aggB.communication_score),
          fillers: aggB.total_fillers - aggA.total_fillers,
        },
      });
    })
  );

  // ---------- question history ----------
  r.get(
    "/question-history",
    ah(async (req, res) => {
      const user = me(req);
      const topic = typeof req.query.topic === "string" ? req.query.topic : "";
      const conds: SQL[] = [eq(interviewSessions.userId, user.id), isNotNull(interviewTurns.answeredAt)];
      if (topic) conds.push(ilike(interviewTurns.topic, `%${topic}%`));
      const rows = await db()
        .select({ t: interviewTurns, title: interviewSessions.title })
        .from(interviewTurns)
        .innerJoin(interviewSessions, eq(interviewTurns.sessionId, interviewSessions.id))
        .where(and(...conds))
        .orderBy(asc(interviewTurns.answeredAt), asc(interviewTurns.id));
      res.json(
        rows.map(({ t, title }) => ({
          turn_id: t.id,
          session_id: t.sessionId,
          session_title: title,
          topic: t.topic,
          interview_mode: t.interviewMode,
          question_text: t.questionText,
          technical_score: t.technicalScore,
          communication_score: t.communicationScore,
          rubric_scores: t.rubricScores,
          speaking_rate_wpm: t.speakingRateWpm,
          filler_count: t.fillerCount,
          has_audio: !!t.audioPath,
          answered_at: iso(t.answeredAt),
        }))
      );
    })
  );

  // ---------- create ----------
  r.post(
    "/",
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(CreateInterviewIn, req.body ?? {});
      if (!["easy", "intermediate", "hard"].includes(body.difficulty)) {
        throw new HttpError(422, "difficulty must be easy, intermediate, or hard");
      }
      const modesList = body.modes.length
        ? body.modes.map((m) => ({ mode: m.mode, count: m.count, duration_minutes: m.duration_minutes }))
        : [{ mode: "technical", count: body.question_count, duration_minutes: body.planned_duration_minutes }];
      for (const m of modesList) {
        if (!VALID_MODES.has(m.mode)) throw new HttpError(422, `Unknown interview mode '${m.mode}'`);
      }

      let resume: typeof resumeDocuments.$inferSelect | undefined;
      if (body.resume_id != null) {
        [resume] = await db().select().from(resumeDocuments).where(eq(resumeDocuments.id, body.resume_id)).limit(1);
        if (!resume || resume.userId !== user.id) throw new HttpError(404, "Resume not found");
      } else {
        [resume] = await db()
          .select()
          .from(resumeDocuments)
          .where(eq(resumeDocuments.userId, user.id))
          .orderBy(desc(resumeDocuments.isActive), desc(resumeDocuments.createdAt), desc(resumeDocuments.id))
          .limit(1);
      }

      let jd: typeof jobDescriptions.$inferSelect | undefined;
      if (body.job_description_id != null) {
        [jd] = await db().select().from(jobDescriptions).where(eq(jobDescriptions.id, body.job_description_id)).limit(1);
        if (!jd || jd.userId !== user.id) throw new HttpError(404, "Job description not found");
      }

      let claims: Array<typeof resumeClaims.$inferSelect> = [];
      if (body.selected_claim_ids.length) {
        claims = await db()
          .select()
          .from(resumeClaims)
          .where(and(inArray(resumeClaims.id, body.selected_claim_ids), eq(resumeClaims.userId, user.id)))
          .orderBy(asc(resumeClaims.id));
      } else if (resume) {
        claims = await db().select().from(resumeClaims).where(eq(resumeClaims.resumeId, resume.id)).orderBy(asc(resumeClaims.id));
      }

      const title =
        body.title.trim() || (jd && jd.company ? `${body.target_role} (${jd.company})` : `${body.target_role} Mock Interview`);
      const bank = await db().select().from(questionBank).orderBy(asc(questionBank.id));
      const prompt = await activePrompt("question_generation");
      const gen = await ai().sessionQuestions({
        target_role: body.target_role.trim(),
        difficulty: body.difficulty,
        n: modesList.reduce((s, m) => s + m.count, 0),
        resume_text: redactContacts(resume?.extractedText ?? ""),
        jd_text: jd?.rawText ?? "",
        focus_topics: body.focus_topics,
        modes: modesList,
        persona: body.interviewer_persona,
        language: body.interview_language,
        claims: claims.map((c) => ({ claim_type: c.claimType, title: c.title, claim_text: c.claimText, technologies: c.technologies })),
        question_bank: bank.map((q) => ({
          topic: q.topic,
          difficulty: q.difficulty,
          category: q.category,
          question_text: q.questionText,
          expected_points: q.expectedPoints,
          tags: q.tags,
        })),
        prompt,
      });
      const promptVer = String(gen.prompt_version || prompt.version).slice(0, 40);

      const session = await db().transaction(async (tx) => {
        const [s] = await tx
          .insert(interviewSessions)
          .values({
            userId: user.id,
            title: title.slice(0, 200),
            targetRole: body.target_role.trim(),
            difficulty: body.difficulty,
            status: "in_progress",
            modes: modesList,
            interviewerPersona: body.interviewer_persona,
            interviewLanguage: body.interview_language,
            plannedDurationMinutes: body.planned_duration_minutes,
            rubricVersion: "v2.0",
            promptVersion: promptVer,
            resumeId: resume?.id ?? null,
            jobDescriptionId: jd?.id ?? null,
            evaluationMode: String(gen.mode ?? "pending").slice(0, 40),
          })
          .returning();
        if (gen.questions.length) {
          await tx.insert(interviewTurns).values(
            gen.questions.map((q, i) => ({
              sessionId: s.id,
              turnIndex: i + 1,
              interviewMode: String(q.interview_mode || "technical").slice(0, 40),
              questionText: q.question,
              topic: String(q.topic ?? "General").slice(0, 120),
              difficulty: String(q.difficulty ?? body.difficulty).slice(0, 30),
              groundedIn: String(q.grounded_in ?? "").slice(0, 255),
              expectedConcepts: q.expected_concepts ?? [],
              promptVersion: promptVer,
            }))
          );
        }
        await audit(user.id, "interview_started", `interview:${s.id}`, s.targetRole, tx);
        return s;
      });
      logger.info({ event: "interview_created", sessionId: session.id, difficulty: session.difficulty }, "Interview session created");
      res.status(201).json(await sessionDetail(session));
    })
  );

  // ---------- get ----------
  r.get(
    "/:sessionId",
    ah(async (req, res) => {
      const s = await getSessionFor(me(req), intParam(req.params.sessionId, "session_id"), true);
      res.json(await sessionDetail(s));
    })
  );

  // ---------- answer a turn ----------
  r.post(
    "/:sessionId/turns/:turnId/answer",
    upload().single("audio"),
    ah(async (req, res) => {
      const user = me(req);
      const sessionId = intParam(req.params.sessionId, "session_id");
      const turnId = intParam(req.params.turnId, "turn_id");
      const f = (req.body ?? {}) as Record<string, unknown>;
      const answerText = formStr(f.answer_text);
      const transcriptText = formStr(f.transcript_text);
      const referenceTranscript = formStr(f.reference_transcript);
      const asrProvider = formStr(f.asr_provider);
      const generateFollowup = formBool(f.generate_followup, true, "generate_followup");

      const session = await getSessionFor(user, sessionId);
      if (session.status === "completed") throw new HttpError(409, "Interview session is already completed");
      const [turn] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, turnId)).limit(1);
      if (!turn || turn.sessionId !== session.id) throw new HttpError(404, "Interview turn not found");
      if (turn.answeredAt !== null) throw new HttpError(409, "This question has already been answered");

      let audioPath: string | null = null;
      let audioBuf: Buffer | null = null;
      let audioFilename: string | null = null;
      let audioDurationS: number | null = null;
      let usedProvider = "";
      let asrNote: string | null = null;

      const file = req.file;
      if (file && file.originalname) {
        const ext = extname(file.originalname).toLowerCase();
        if (!ALLOWED_AUDIO_EXT.has(ext)) throw new HttpError(415, `Unsupported audio format '${ext}'. Allowed: wav, flac, mp3`);
        if (file.buffer.length === 0) throw new HttpError(422, "Corrupted or undecodable audio recording");
        checkSize(file.buffer);
        const safe = safeName(file.originalname);
        audioBuf = file.buffer;
        audioPath = await saveUpload("interviews", user.id, safe, audioBuf, `turn_${turn.id}_`);
        try {
          const info = await ai().inspectAudio(audioBuf, safe);
          if (!(info.duration_s > 0)) throw new HttpError(422, "empty");
          audioDurationS = round(Number(info.duration_s), 3);
          audioFilename = safe;
        } catch (e) {
          await discardFile(audioPath);
          if (e instanceof HttpError && e.status >= 400 && e.status < 500) {
            throw new HttpError(422, "Corrupted or undecodable audio recording");
          }
          throw e;
        }
      }

      // From here on, any failure must not leave an orphaned recording behind.
      try {
        const typed = answerText.trim() || transcriptText.trim();
        let resolvedTranscript = transcriptText.trim() || answerText.trim();
        // Server ASR: the provider the candidate picked, or (when they recorded audio but have no transcript) the
        // configured default (Groq Whisper). Browser captions/typed text win when present and no provider was picked.
        const provider = asrProvider && asrProvider !== "auto" ? asrProvider : !typed || asrProvider === "auto" ? config().defaultAsrProvider : "";
        let asrError = "";
        if (audioPath && audioBuf && provider) {
          try {
            const { cfg, label } = await registeredAsrConfig(provider);
            const asr = await ai().transcribe(audioBuf, audioFilename ?? "audio.wav", provider, cfg as Json);
            if (asr.text.trim()) resolvedTranscript = asr.text.trim();
            usedProvider = label;
          } catch (e) {
            asrError = e instanceof HttpError ? e.message : (e as Error)?.message ?? String(e);
            asrNote = `Speech-to-text (${provider}) failed: ${asrError}`;
            logger.warn({ event: "asr_failed", sessionId: session.id, turnId: turn.id, provider, err: asrError.slice(0, 200) }, "Transcription failed");
          }
        }

        const finalAnswer = answerText.trim() || resolvedTranscript;
        if (!finalAnswer) {
          // Never evaluate a placeholder: nothing was captured, so nothing is scored and the turn stays open.
          if (audioPath) {
            throw new HttpError(
              422,
              asrError
                ? `We couldn't transcribe your recording (${asrError.slice(0, 160)}). Nothing was scored. Record again or type your answer.`
                : "No speech was recognised in your recording, so nothing was scored. Record again closer to the microphone, or type your answer."
            );
          }
          throw new HttpError(422, "Provide either an audio recording or a written/transcribed answer");
        }

        const speech: SpeechAnalysis = await ai().analyzeSpeech(audioBuf, audioFilename, resolvedTranscript || finalAnswer);

        let werVal: number | null = null;
        let cerVal: number | null = null;
        const refClean = referenceTranscript.trim() || null;
        const hyp = resolvedTranscript || finalAnswer;
        if (refClean && hyp) {
          const m = await ai().werCer(refClean, hyp);
          werVal = round(m.wer, 4);
          cerVal = round(m.cer, 4);
        }

        const [resume] = session.resumeId
          ? await db().select().from(resumeDocuments).where(eq(resumeDocuments.id, session.resumeId)).limit(1)
          : [];

        const allowFu = generateFollowup && !turn.isFollowup;
        const evalReq = await buildEvaluateRequest(turn, session, finalAnswer, speech as unknown as Json, allowFu);
        const outcome = await runEvaluation(evalReq, { sessionId: session.id, turnId: turn.id });
        const ev = outcome.ok ? outcome.ev : null;

        const result = await db().transaction(async (tx) => {
          // Lock the session row: serializes concurrent answers (turn_index shifting, duration accumulation).
          const [s] = await tx.select().from(interviewSessions).where(eq(interviewSessions.id, session.id)).for("update");
          if (!s || s.status === "completed") throw new HttpError(409, "Interview session is already completed");

          const [updated] = await tx
            .update(interviewTurns)
            .set({
              answerText: finalAnswer,
              audioPath,
              audioFilename,
              audioDurationS,
              transcriptText: resolvedTranscript,
              referenceTranscript: refClean,
              asrProvider: usedProvider.slice(0, 40),
              wer: werVal,
              cer: cerVal,
              speakingRateWpm: speech.speaking_rate_wpm,
              speechDurationS: speech.speech_duration_s,
              silenceDurationS: speech.silence_duration_s,
              fillerCount: speech.filler_count,
              fillerWords: speech.filler_breakdown,
              repeatedPhrases: speech.repeated_phrases,
              avgPauseS: speech.avg_pause_s,
              audioQualityStatus: String(speech.audio_quality_status ?? "unknown").slice(0, 20),
              audioAnalysis: (speech.audio_analysis ?? {}) as Record<string, unknown>,
              wordTimestamps: speech.word_timestamps,
              ...evaluationColumns(outcome),
              answeredAt: new Date(),
            })
            .where(and(eq(interviewTurns.id, turn.id), isNull(interviewTurns.answeredAt)))
            .returning();
          if (!updated) throw new HttpError(409, "This question has already been answered");

          // Resume claim practice count when the question was grounded in a claim.
          if (ev && (updated.groundedIn ?? "").includes("Resume claim:") && resume) {
            const resumeClaimRows = await tx.select().from(resumeClaims).where(eq(resumeClaims.resumeId, resume.id));
            const hits = resumeClaimRows.filter((c) => c.title && updated.groundedIn.includes(c.title)).map((c) => c.id);
            if (hits.length) {
              await tx
                .update(resumeClaims)
                .set({
                  practicedCount: sql`${resumeClaims.practicedCount} + 1`,
                  ...((ev.technical_score ?? 0) >= 75 ? { verifiedExplained: true } : {}),
                })
                .where(inArray(resumeClaims.id, hits));
            }
          }

          const prevDur = Number(s.durationS ?? 0);
          const added = audioDurationS ? audioDurationS : Math.max(30, finalAnswer.split(/\s+/).filter(Boolean).length * 0.5);
          const newDur = round(prevDur + added, 1);
          await tx.update(interviewSessions).set({ durationS: newDur }).where(eq(interviewSessions.id, s.id));

          let followup: TurnRow | null = null;
          const fuText = ev?.followup_question;
          if (ev && fuText && allowFu) {
            // Shift later turns by +1 in two steps (via negatives) so UNIQUE(session_id, turn_index) holds per row.
            const later = and(eq(interviewTurns.sessionId, s.id), gt(interviewTurns.turnIndex, updated.turnIndex));
            await tx.update(interviewTurns).set({ turnIndex: sql`-(${interviewTurns.turnIndex} + 1)` }).where(later);
            await tx
              .update(interviewTurns)
              .set({ turnIndex: sql`-${interviewTurns.turnIndex}` })
              .where(and(eq(interviewTurns.sessionId, s.id), lt(interviewTurns.turnIndex, 0)));
            [followup] = await tx
              .insert(interviewTurns)
              .values({
                sessionId: s.id,
                turnIndex: updated.turnIndex + 1,
                isFollowup: true,
                parentTurnId: updated.id,
                interviewMode: updated.interviewMode,
                questionText: fuText,
                topic: updated.topic,
                difficulty: updated.difficulty,
                groundedIn: `Adaptive follow-up to turn ${updated.turnIndex}`,
                expectedConcepts: (ev.missing_concepts ?? []).slice(0, 3),
                promptVersion: String(ev.prompt_version).slice(0, 40),
              })
              .returning();
          }
          return { updated, followup, newDur };
        });

        logger.info(
          {
            event: "interview_turn_answered",
            sessionId: session.id,
            turnId: result.updated.id,
            hasAudio: Boolean(audioPath),
            asrProvider: usedProvider || null,
            evaluationStatus: result.updated.evaluationStatus,
            evaluationMode: result.updated.evaluationMode,
            overallScore: result.updated.overallScore,
          },
          "Interview turn answered"
        );
        res.json({
          turn: await turnDict(result.updated, { includeWaveform: true }),
          followup_turn: result.followup ? await turnDict(result.followup) : null,
          asr_note: asrNote,
          evaluation_error: outcome.ok ? null : outcome.error,
          session_duration_s: result.newDur,
        });
      } catch (e) {
        await discardFile(audioPath);
        throw e;
      }
    })
  );

  // ---------- retry a failed evaluation ----------
  r.post(
    "/:sessionId/turns/:turnId/evaluate",
    ah(async (req, res) => {
      const user = me(req);
      const session = await getSessionFor(user, intParam(req.params.sessionId, "session_id"));
      const turnId = intParam(req.params.turnId, "turn_id");
      const [turn] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, turnId)).limit(1);
      if (!turn || turn.sessionId !== session.id) throw new HttpError(404, "Interview turn not found");
      if (turn.answeredAt === null || !turn.answerText.trim()) throw new HttpError(409, "This question has no saved answer to evaluate");
      if (turn.evaluationStatus === "evaluated") return void res.json({ turn: await turnDict(turn), evaluation_error: null });

      const speech = {
        speaking_rate_wpm: turn.speakingRateWpm,
        filler_count: turn.fillerCount,
        avg_pause_s: turn.avgPauseS,
        audio_quality_status: turn.audioQualityStatus,
      } as unknown as Json;
      const evalReq = await buildEvaluateRequest(turn, session, turn.answerText, speech, false);
      const outcome = await runEvaluation(evalReq, { sessionId: session.id, turnId: turn.id });
      const [updated] = await db()
        .update(interviewTurns)
        .set(evaluationColumns(outcome))
        .where(and(eq(interviewTurns.id, turn.id), eq(interviewTurns.sessionId, session.id)))
        .returning();
      logger.info(
        { event: "interview_turn_reevaluated", sessionId: session.id, turnId: turn.id, evaluationStatus: updated.evaluationStatus },
        "Evaluation retried"
      );
      res.json({ turn: await turnDict(updated), evaluation_error: outcome.ok ? null : outcome.error });
    })
  );

  // ---------- audio ----------
  r.get(
    "/:sessionId/turns/:turnId/audio",
    ah(async (req, res, next) => {
      const session = await getSessionFor(me(req), intParam(req.params.sessionId, "session_id"), true);
      const turnId = intParam(req.params.turnId, "turn_id");
      const [turn] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, turnId)).limit(1);
      const full = turn && turn.sessionId === session.id ? storedAudio(turn.audioPath) : null;
      if (!turn || !full) throw new HttpError(404, "Audio recording not found");
      await sendStoredFile(res, next, full, {
        downloadName: turn.audioFilename || `turn_${turn.id}.wav`,
        notFoundMessage: "Audio recording not found",
      });
    })
  );

  // ---------- notes ----------
  r.post(
    "/:sessionId/notes",
    ah(async (req, res) => {
      const user = me(req);
      const sessionId = intParam(req.params.sessionId, "session_id");
      const body = parse(NoteIn, req.body ?? {});
      const session = await getSessionFor(user, sessionId);
      const [turn] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, body.turn_id)).limit(1);
      if (!turn || turn.sessionId !== session.id) throw new HttpError(404, "Interview turn not found");
      const [note] = await db()
        .insert(interviewNotes)
        .values({ userId: user.id, sessionId: session.id, turnId: turn.id, timestampS: body.timestamp_s, noteText: body.note_text.trim() })
        .returning();
      res.status(201).json({
        id: note.id,
        turn_id: note.turnId,
        timestamp_s: note.timestampS,
        note_text: note.noteText,
        created_at: iso(note.createdAt),
      });
    })
  );

  r.delete(
    "/:sessionId/notes/:noteId",
    ah(async (req, res) => {
      const user = me(req);
      const sessionId = intParam(req.params.sessionId, "session_id");
      const noteId = intParam(req.params.noteId, "note_id");
      await getSessionFor(user, sessionId);
      const deleted = await db()
        .delete(interviewNotes)
        .where(and(eq(interviewNotes.id, noteId), eq(interviewNotes.sessionId, sessionId), eq(interviewNotes.userId, user.id)))
        .returning({ id: interviewNotes.id });
      if (!deleted.length) throw new HttpError(404, "Note not found");
      res.json({ deleted: true });
    })
  );

  // ---------- bookmarks ----------
  r.post(
    "/:sessionId/bookmarks",
    ah(async (req, res) => {
      const user = me(req);
      const sessionId = intParam(req.params.sessionId, "session_id");
      const body = parse(BookmarkIn, req.body ?? {});
      const session = await getSessionFor(user, sessionId);
      const [turn] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, body.turn_id)).limit(1);
      if (!turn || turn.sessionId !== session.id) throw new HttpError(404, "Interview turn not found");
      const label = body.label.trim() || "Key Answer";
      const [bm] = await db()
        .insert(interviewBookmarks)
        .values({ userId: user.id, sessionId: session.id, turnId: turn.id, label, needsRevision: body.needs_revision })
        .onConflictDoUpdate({
          target: [interviewBookmarks.userId, interviewBookmarks.turnId],
          set: { label, needsRevision: body.needs_revision },
        })
        .returning();
      res.json({ id: bm.id, turn_id: bm.turnId, label: bm.label, needs_revision: bm.needsRevision });
    })
  );

  r.delete(
    "/:sessionId/bookmarks/:turnId",
    ah(async (req, res) => {
      const user = me(req);
      const sessionId = intParam(req.params.sessionId, "session_id");
      const turnId = intParam(req.params.turnId, "turn_id");
      await getSessionFor(user, sessionId);
      const deleted = await db()
        .delete(interviewBookmarks)
        .where(
          and(eq(interviewBookmarks.userId, user.id), eq(interviewBookmarks.turnId, turnId), eq(interviewBookmarks.sessionId, sessionId))
        )
        .returning({ id: interviewBookmarks.id });
      if (!deleted.length) throw new HttpError(404, "Bookmark not found");
      res.json({ deleted: true });
    })
  );

  // ---------- reviewer human review ----------
  r.patch(
    "/:sessionId/turns/:turnId/review",
    requireRoles("reviewer", "admin"),
    ah(async (req, res) => {
      const reviewer = me(req);
      const sessionId = intParam(req.params.sessionId, "session_id");
      const turnId = intParam(req.params.turnId, "turn_id");
      const body = parse(HumanReviewIn, req.body ?? {});
      const session = await getSessionFor(reviewer, sessionId, true);
      const [turn] = await db().select().from(interviewTurns).where(eq(interviewTurns.id, turnId)).limit(1);
      if (!turn || turn.sessionId !== session.id) throw new HttpError(404, "Interview turn not found");
      if (session.userId === reviewer.id) throw new HttpError(403, "Reviewers cannot review their own interview turns");
      const updated = await db().transaction(async (tx) => {
        const [u] = await tx
          .update(interviewTurns)
          .set({
            humanReviewScore: body.human_review_score,
            humanReviewerId: reviewer.id,
            humanReviewComment: body.human_review_comment.trim(),
          })
          .where(eq(interviewTurns.id, turn.id))
          .returning();
        await audit(reviewer.id, "turn_human_review", `turn:${turn.id}`, `score=${pyFloat(body.human_review_score)}`, tx);
        return u;
      });
      res.json({
        turn_id: updated.id,
        human_review_score: updated.humanReviewScore,
        human_review_comment: updated.humanReviewComment,
      });
    })
  );

  // ---------- complete ----------
  r.post(
    "/:sessionId/complete",
    ah(async (req, res) => {
      const user = me(req);
      const session = await getSessionFor(user, intParam(req.params.sessionId, "session_id"));
      if (session.status === "completed") return void res.json(await sessionDetail(session));

      const turns = await sessionTurns(session.id);
      // Scoring policy (see services/answerEvaluation.ts aggregateSession): evaluated turns only, follow-ups weigh
      // 0.5; failed/unanswered turns are excluded and never counted as zero.
      const agg = aggregateSession(turns);
      const answered = agg.evaluated;
      if (!answered.length) {
        throw new HttpError(
          422,
          agg.counts.failed
            ? "None of your answers has been evaluated yet. Retry the failed evaluations before completing the interview."
            : "Answer at least one question before completing the interview"
        );
      }
      const techAvg = agg.technical as number;
      const commAvg = agg.communication as number;
      const overallAvg = agg.overall as number;

      const byTopic = new Map<string, number[]>();
      for (const t of answered) {
        const arr = byTopic.get(t.topic) ?? [];
        arr.push(Number(t.technicalScore ?? 0));
        byTopic.set(t.topic, arr);
      }
      const skillScores: Record<string, number> = {};
      for (const [k, v] of byTopic) skillScores[k] = round(avg(v), 1);

      const report = await ai().report({
        title: session.title,
        target_role: session.targetRole,
        turns: answered.map((t) => ({
          turn_index: t.turnIndex,
          topic: t.topic,
          overall_score: t.overallScore,
          technical_score: t.technicalScore,
          communication_score: t.communicationScore,
          missing_concepts: t.missingConcepts,
          feedback: t.feedback,
        })),
        prompt: await activePrompt("report_synthesis"),
      });

      const now = new Date();
      const durationS = session.durationS
        ? session.durationS
        : round(Math.max(60, (now.getTime() - session.startedAt.getTime()) / 1000), 1);

      const done = await db().transaction(async (tx) => {
        const [u] = await tx
          .update(interviewSessions)
          .set({
            status: "completed",
            completedAt: now,
            durationS,
            technicalScore: techAvg,
            communicationScore: commAvg,
            overallScore: overallAvg,
            skillScores,
            reportSummary: report.report_summary,
            strengths: report.strengths,
            improvements: report.improvements,
            recommendedTopics: report.recommended_topics,
            evaluationMode: String(report.evaluation_mode).slice(0, 40),
          })
          .where(and(eq(interviewSessions.id, session.id), eq(interviewSessions.status, "in_progress")))
          .returning();
        if (!u) return null; // completed concurrently
        await audit(user.id, "interview_completed", `interview:${u.id}`, `tech=${pyFloat(techAvg)},comm=${pyFloat(commAvg)}`, tx);
        await audit(user.id, "report_generated", `interview:${u.id}`, u.title, tx);
        return u;
      });
      const final = done ?? (await getSessionFor(user, session.id));
      if (done) {
        logger.info({ event: "interview_completed", sessionId: done.id, overallScore: done.overallScore }, "Interview session completed");
      }
      res.json(await sessionDetail(final));
    })
  );

  // ---------- report ----------
  r.get(
    "/:sessionId/report",
    ah(async (req, res) => {
      const s = await getSessionFor(me(req), intParam(req.params.sessionId, "session_id"), true);
      const data = await sessionDetail(s);
      const format = typeof req.query.format === "string" ? req.query.format : "json";
      if (format !== "md") return void res.json(data);
      const lines: string[] = [
        `# VoxPrep AI Evaluation Report — ${s.title}`,
        `- **Role:** ${s.targetRole} | **Difficulty:** ${s.difficulty} | **Language:** ${s.interviewLanguage}`,
        `- **Technical Evaluation:** ${pyFloat(s.technicalScore)}/100 | **Speech & Communication:** ${pyFloat(s.communicationScore)}/100`,
        `- **Summary:** ${s.reportSummary}`,
        "",
        "## Strengths",
        ...(s.strengths ?? []).map((i) => `- ${i}`),
        "",
        "## Improvements",
        ...(s.improvements ?? []).map((i) => `- ${i}`),
        "",
        "## Question-by-Question Breakdown",
      ];
      for (const t of data.turns) {
        const join = (v: unknown) => ((v as string[]) ?? []).join(", ") || "—";
        lines.push(
          `### Q${t.turn_index} [${t.interview_mode}] (${t.topic}) — Tech: ${pyFloat(t.technical_score)} | Comm: ${pyFloat(t.communication_score)}`
        );
        lines.push(`**Question:** ${t.question_text}`);
        lines.push(`**Answer/Transcript:** ${(t.answer_text as string) || (t.transcript_text as string) || "Not answered"}`);
        lines.push(`**Correct Concepts:** ${join(t.correct_concepts)}`);
        lines.push(`**Missing Concepts:** ${join(t.missing_concepts)}`);
        lines.push(
          `**Speech:** WPM=${pyFloat(t.speaking_rate_wpm)}, Fillers=${pyStr(t.filler_count)}, Quality=${pyStr(t.audio_quality_status)}`
        );
        lines.push(`**Feedback:** ${t.feedback}`);
        lines.push("");
      }
      res
        .status(200)
        .type("text/markdown; charset=utf-8")
        .setHeader("Content-Disposition", `attachment; filename="voxprep-report-${s.id}.md"`);
      res.send(lines.join("\n"));
    })
  );

  // ---------- delete ----------
  r.delete(
    "/:sessionId",
    ah(async (req, res) => {
      const user = me(req);
      const sessionId = intParam(req.params.sessionId, "session_id");
      const s = await getSessionFor(user, sessionId);
      const turns = await sessionTurns(s.id);
      await db().transaction(async (tx) => {
        await tx.delete(interviewSessions).where(eq(interviewSessions.id, s.id)); // cascades turns, notes, bookmarks
        await audit(user.id, "interview_deleted", `interview:${sessionId}`, "", tx);
      });
      // Files are removed only after the delete committed.
      for (const t of turns) {
        const full = storedAudio(t.audioPath);
        if (full) await discardFile(full);
      }
      res.json({ deleted: true });
    })
  );

  return r;
}
