/**
 * /api/live-interviews/* — real-time AI video interviews.
 *
 * Lifecycle: create (plan generated) -> start -> respond* (each answer returns the interviewer's next line)
 *            -> [pause/resume] -> end (report) ; plus report, audio, TTS, deletion.
 * Status:    ready -> active <-> paused -> closing -> completed
 *
 * Every respond call names the interviewer message it answers (expected_seq). A stale or duplicate submit
 * (double click, retry after a dropped connection, two tabs) gets 409 with the current state instead of
 * creating a second answer, which is what makes reconnecting safe.
 */
import { extname } from "node:path";
import { and, asc, desc, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { upload } from "../createApp.js";
import { config } from "../config.js";
import { db } from "../db/client.js";
import { liveInterviewMessages, liveInterviewSessions, questionBank } from "../db/schema/index.js";
import type { LivePlan } from "../db/schema/liveInterviews.js";
import { audit } from "../lib/audit.js";
import { me, requireAuth } from "../lib/auth.js";
import { ah, HttpError, intParam, parse, round } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { checkSize, discardFile, safeName, saveUpload, sendStoredFile } from "../lib/storage.js";
import { ai, type InterviewerNextRes, type Json } from "../services/aiClient.js";
import { registeredAsrConfig, storedAudio } from "../services/interviewService.js";
import {
  buildCandidateContext,
  capabilities,
  deleteSessionRecordings,
  DIFFICULTIES,
  elapsedS,
  getLiveSessionFor,
  INTERVIEW_TYPES,
  LEVEL,
  liveMessages,
  messagePublic,
  sessionPublic,
  type LiveMessage,
} from "../services/liveInterview.js";

const TYPE_TITLES: Record<string, string> = {
  hr: "HR",
  technical: "Technical",
  behavioral: "Behavioral",
  project: "Project deep dive",
  mixed: "Mixed",
};
const shortList = z.array(z.string().trim().min(1).max(60)).max(10).default([]);
const CreateIn = z.object({
  target_role: z.string().trim().min(2).max(140),
  interview_type: z.enum(INTERVIEW_TYPES).default("mixed"),
  difficulty: z.enum(DIFFICULTIES).default("intermediate"),
  duration_minutes: z.number().int().min(5).max(60).default(15),
  resume_id: z.number().int().nullable().optional(),
  job_description_id: z.number().int().nullable().optional(),
  focus_skills: shortList,
  areas_of_interest: shortList,
  record_audio: z.boolean().default(false),
  recording_consent: z.boolean().default(false),
});

const ACTION_KIND: Record<InterviewerNextRes["action"], string> = {
  follow_up: "followup",
  next_topic: "question",
  close: "closing",
  repeat: "repeat",
  clarify: "clarify",
};
const formStr = (v: unknown, max = 20_000) => (typeof v === "string" ? v : "").slice(0, max);

/** The question text an interviewer message actually asked (the greeting message carries none). */
function isQuestionKind(kind: string) {
  return ["question", "followup", "repeat", "clarify"].includes(kind);
}

/** The question as originally asked: repeats and clarifications restate it with a preamble. */
export function originalQuestionBefore(msgs: Array<{ role: string; kind: string; text: string }>, end = msgs.length) {
  for (let j = end - 1; j >= 0; j--) {
    if (msgs[j].role === "interviewer" && (msgs[j].kind === "question" || msgs[j].kind === "followup")) return msgs[j].text;
  }
  return "";
}

export function liveInterviewsRouter() {
  const r = Router();
  r.use(requireAuth);

  // ---------- capabilities: which engines the room will use ----------
  r.get(
    "/capabilities",
    ah(async (_req, res) => {
      res.json(await capabilities());
    })
  );

  // ---------- context: what the interviewer will personalise on (for the setup screen) ----------
  r.get(
    "/context",
    ah(async (req, res) => {
      const user = me(req);
      const resumeId = req.query.resume_id !== undefined ? intParam(req.query.resume_id, "resume_id") : null;
      const { candidate, summary, resumeId: rid } = await buildCandidateContext(user, resumeId, {
        targetRole: "",
        focusSkills: [],
        interests: [],
      });
      res.json({
        resume_id: rid,
        target_role: candidate.target_role,
        skills: candidate.skills,
        interests: candidate.interests,
        goals: candidate.goals,
        summary,
      });
    })
  );

  // ---------- list ----------
  r.get(
    "/",
    ah(async (req, res) => {
      const rows = await db()
        .select()
        .from(liveInterviewSessions)
        .where(eq(liveInterviewSessions.userId, me(req).id))
        .orderBy(desc(liveInterviewSessions.createdAt), desc(liveInterviewSessions.id))
        .limit(50);
      res.json({ items: rows.map((s) => sessionPublic(s)) });
    })
  );

  // ---------- create: build context, generate the personalised plan ----------
  r.post(
    "/",
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(CreateIn, req.body ?? {});
      if (body.record_audio && !body.recording_consent) {
        throw new HttpError(422, "Storing answer audio requires your explicit consent (recording_consent=true).");
      }
      const caps = await capabilities(true);
      if (caps.ai_service !== "ok") throw new HttpError(503, "The AI service is not reachable, so the interviewer cannot run. Start ai-service and try again.");

      const { candidate, summary, resumeId } = await buildCandidateContext(user, body.resume_id, {
        targetRole: body.target_role,
        focusSkills: body.focus_skills,
        interests: body.areas_of_interest,
        jobDescriptionId: body.job_description_id,
      });
      const bank = await db().select().from(questionBank).orderBy(asc(questionBank.id));
      const plan = await ai().interviewerPlan({
        candidate,
        config: { interview_type: body.interview_type, difficulty: body.difficulty, duration_minutes: body.duration_minutes },
        question_bank: bank.map((q) => ({
          topic: q.topic,
          difficulty: q.difficulty,
          category: q.category,
          question_text: q.questionText,
          expected_points: q.expectedPoints,
          tags: q.tags,
        })),
      });
      if (!plan?.topics?.length) throw new HttpError(502, "The interviewer could not build a plan. Please try again.");

      const [s] = await db()
        .insert(liveInterviewSessions)
        .values({
          userId: user.id,
          status: "ready",
          title: `${TYPE_TITLES[body.interview_type]} interview · ${body.target_role}`.slice(0, 200),
          targetRole: body.target_role,
          interviewType: body.interview_type,
          difficulty: body.difficulty,
          durationMinutes: body.duration_minutes,
          resumeId,
          focusSkills: body.focus_skills,
          areasOfInterest: body.areas_of_interest,
          recordAudio: body.record_audio,
          consentAt: body.record_audio ? new Date() : null,
          contextSummary: summary,
          plan: plan as LivePlan,
          engineMode: String(plan.mode ?? "heuristic").slice(0, 30),
          difficultyLevel: LEVEL[body.difficulty] ?? 2,
        })
        .returning();
      await audit(user.id, "live_interview_created", `live_interview:${s.id}`, `${s.interviewType} · ${s.targetRole}`);
      logger.info({ event: "live_interview_created", sessionId: s.id, interviewType: s.interviewType, engineMode: s.engineMode }, "Live video interview created");
      res.status(201).json(sessionPublic(s, []));
    })
  );

  // ---------- state (session recovery after reload / reconnect) ----------
  r.get(
    "/:id",
    ah(async (req, res) => {
      const s = await getLiveSessionFor(me(req), intParam(req.params.id));
      res.json(sessionPublic(s, await liveMessages(s.id)));
    })
  );

  // ---------- start: greeting + first question (idempotent) ----------
  r.post(
    "/:id/start",
    ah(async (req, res) => {
      const user = me(req);
      const id = intParam(req.params.id);
      const out = await db().transaction(async (tx) => {
        const s = await getLiveSessionFor(user, id, tx, true);
        if (s.status === "completed") throw new HttpError(409, "This interview has already ended");
        const existing = await liveMessages(s.id, tx);
        if (existing.length) return { s, msgs: existing }; // already started: just return the state
        const first = s.plan.topics[0];
        const level = String(s.difficultyLevel);
        await tx.insert(liveInterviewMessages).values([
          { sessionId: s.id, seq: 1, role: "interviewer", kind: "greeting", text: `${s.plan.greeting} ${s.plan.format_explanation}`, topicIndex: 0 },
          { sessionId: s.id, seq: 2, role: "interviewer", kind: "question", text: first.variants?.[level] || first.opening_question, topicIndex: 0, engineMode: s.engineMode },
        ]);
        const [u] = await tx
          .update(liveInterviewSessions)
          .set({ status: "active", startedAt: new Date() })
          .where(eq(liveInterviewSessions.id, s.id))
          .returning();
        await audit(user.id, "live_interview_started", `live_interview:${s.id}`, s.targetRole, tx);
        return { s: u, msgs: await liveMessages(s.id, tx) };
      });
      res.json(sessionPublic(out.s, out.msgs));
    })
  );

  // ---------- pause / resume ----------
  r.post(
    "/:id/pause",
    ah(async (req, res) => {
      const s = await getLiveSessionFor(me(req), intParam(req.params.id));
      if (s.status !== "active") throw new HttpError(409, `Cannot pause an interview that is ${s.status}`);
      const [u] = await db().update(liveInterviewSessions).set({ status: "paused", pausedAt: new Date() }).where(eq(liveInterviewSessions.id, s.id)).returning();
      res.json(sessionPublic(u));
    })
  );
  r.post(
    "/:id/resume",
    ah(async (req, res) => {
      const s = await getLiveSessionFor(me(req), intParam(req.params.id));
      if (s.status !== "paused") throw new HttpError(409, `Cannot resume an interview that is ${s.status}`);
      const pausedFor = s.pausedAt ? (Date.now() - s.pausedAt.getTime()) / 1000 : 0;
      const [u] = await db()
        .update(liveInterviewSessions)
        .set({ status: "active", pausedAt: null, pausedTotalS: round(Number(s.pausedTotalS) + pausedFor, 1) })
        .where(eq(liveInterviewSessions.id, s.id))
        .returning();
      res.json(sessionPublic(u));
    })
  );

  // ---------- respond: the candidate's answer -> the interviewer's next line ----------
  r.post(
    "/:id/respond",
    upload().single("audio"),
    ah(async (req, res) => {
      const user = me(req);
      const id = intParam(req.params.id);
      const f = (req.body ?? {}) as Record<string, unknown>;
      const expectedSeq = intParam(f.expected_seq, "expected_seq");
      const clientTranscript = formStr(f.client_transcript).trim();
      const typed = String(f.typed ?? "") === "1";
      const request = f.request === "skip" ? "skip" : "answer";

      const s = await getLiveSessionFor(user, id);
      if (s.status === "paused") throw new HttpError(409, "The interview is paused. Resume it to continue.");
      if (s.status !== "active") throw new HttpError(409, `The interview is ${s.status}`);
      const msgs = await liveMessages(s.id);
      const last = msgs[msgs.length - 1];
      if (!last || last.role !== "interviewer" || last.seq !== expectedSeq) {
        throw new HttpError(409, { message: "This answer is out of date; the interview has moved on.", current_seq: last?.seq ?? 0 });
      }
      const caps = await capabilities();

      // Audio: decoded and analysed in memory; written to disk only with recording consent.
      let audioBuf: Buffer | null = null;
      let audioName = "answer.wav";
      let audioDuration: number | null = null;
      const file = req.file;
      if (file && file.originalname) {
        const ext = extname(file.originalname).toLowerCase();
        if (ext !== ".wav") throw new HttpError(415, "Answer audio must be WAV");
        checkSize(file.buffer);
        audioName = safeName(file.originalname);
        try {
          const info = await ai().inspectAudio(file.buffer, audioName);
          audioDuration = round(Number(info.duration_s), 2);
          audioBuf = audioDuration > 0 ? file.buffer : null;
        } catch (e) {
          if (e instanceof HttpError && e.status < 500) throw new HttpError(422, "The answer audio could not be decoded");
          throw e;
        }
      }

      let transcript = clientTranscript;
      let source = typed ? "typed" : clientTranscript ? "browser" : "";
      let note: string | null = null;
      if (audioBuf && request === "answer" && caps.asr !== "browser") {
        try {
          const { cfg } = caps.asr === "faster_whisper" ? await registeredAsrConfig("faster_whisper") : { cfg: {} };
          const asr = await ai().transcribe(audioBuf, audioName, caps.asr, cfg as Json, "en");
          if (asr.text.trim()) {
            transcript = asr.text.trim();
            source = caps.asr;
          }
        } catch (e) {
          note = `Server transcription failed (${(e as Error).message}); used the browser's live transcript instead.`;
        }
      }

      let delivery: Record<string, unknown> = {};
      if (audioBuf && transcript) {
        try {
          const sp = await ai().analyzeSpeech(audioBuf, audioName, transcript);
          delivery = {
            wpm: sp.speaking_rate_wpm,
            filler_count: sp.filler_count,
            filler_breakdown: sp.filler_breakdown,
            pause_count: sp.pause_count,
            long_pauses: sp.longest_pause_s && sp.longest_pause_s > 3 ? 1 : 0,
            longest_pause_s: sp.longest_pause_s,
            duration_s: audioDuration,
            audio_quality: sp.audio_quality_status,
          };
        } catch {
          delivery = { duration_s: audioDuration };
        }
      } else if (audioDuration) {
        delivery = { duration_s: audioDuration };
      }

      const plan = s.plan;
      const next = await ai().interviewerNext({
        target_role: s.targetRole,
        interview_type: s.interviewType,
        topics: plan.topics,
        closing: plan.closing,
        history: msgs.map((m) => ({ role: m.role as "interviewer" | "candidate", text: m.text, kind: m.kind })),
        current_topic_index: s.currentTopicIndex,
        followups_on_topic: s.followupsOnTopic,
        difficulty_level: s.difficultyLevel,
        current_question: originalQuestionBefore(msgs) || plan.topics[s.currentTopicIndex]?.opening_question || last.text,
        current_kind: last.kind,
        followup_expected: last.followupExpected ?? [],
        candidate_answer: transcript,
        request,
        consecutive_empty: s.consecutiveEmpty,
        elapsed_s: elapsedS(s),
        duration_minutes: s.durationMinutes,
      });
      const action = next.action in ACTION_KIND ? next.action : "next_topic";
      const candidateKind = request === "skip" ? "skip" : action === "repeat" ? "meta" : action === "clarify" ? "empty" : "answer";

      const audioPath = audioBuf && s.recordAudio ? await saveUpload("live-interviews", user.id, audioName, audioBuf, `s${s.id}_`) : null;
      try {
        const out = await db().transaction(async (tx) => {
          const locked = await getLiveSessionFor(user, s.id, tx, true);
          const [lastNow] = await tx
            .select({ seq: liveInterviewMessages.seq })
            .from(liveInterviewMessages)
            .where(eq(liveInterviewMessages.sessionId, s.id))
            .orderBy(desc(liveInterviewMessages.seq))
            .limit(1);
          if (locked.status !== "active" || lastNow?.seq !== expectedSeq) {
            throw new HttpError(409, { message: "This answer is out of date; the interview has moved on.", current_seq: lastNow?.seq ?? 0 });
          }
          const [cand] = await tx
            .insert(liveInterviewMessages)
            .values({
              sessionId: s.id,
              seq: expectedSeq + 1,
              role: "candidate",
              kind: candidateKind,
              text: transcript || (request === "skip" ? "(skipped)" : ""),
              topicIndex: locked.currentTopicIndex,
              analysis: next.analysis ?? null,
              transcriptSource: source.slice(0, 40),
              audioPath,
              audioDurationS: audioDuration,
              delivery,
              engineMode: String(next.mode ?? "").slice(0, 30),
            })
            .returning();
          const [intv] = await tx
            .insert(liveInterviewMessages)
            .values({
              sessionId: s.id,
              seq: expectedSeq + 2,
              role: "interviewer",
              kind: ACTION_KIND[action],
              text: next.utterance,
              topicIndex: Math.max(0, Math.min(plan.topics.length - 1, next.next_topic_index)),
              followupExpected: next.followup_expected ?? [],
              engineMode: String(next.mode ?? "").slice(0, 30),
            })
            .returning();
          const [u] = await tx
            .update(liveInterviewSessions)
            .set({
              currentTopicIndex: intv.topicIndex,
              followupsOnTopic: Math.max(0, next.followups_on_topic),
              difficultyLevel: Math.max(1, Math.min(3, next.difficulty_level)),
              consecutiveEmpty: action === "clarify" ? locked.consecutiveEmpty + 1 : 0,
              engineMode: locked.engineMode === "groq" || next.mode === "groq" ? "groq" : String(next.mode ?? locked.engineMode).slice(0, 30),
              status: action === "close" ? "closing" : "active",
            })
            .where(eq(liveInterviewSessions.id, s.id))
            .returning();
          return { cand, intv, u };
        });
        res.json({
          candidate_message: messagePublic(out.cand),
          interviewer_message: messagePublic(out.intv),
          action,
          status: out.u.status,
          progress: { current_topic_index: out.u.currentTopicIndex, total_topics: plan.topics.length },
          elapsed_s: elapsedS(out.u),
          transcript,
          transcript_source: source || null,
          note,
        });
      } catch (e) {
        await discardFile(audioPath);
        throw e;
      }
    })
  );

  // ---------- end: generate the report (idempotent) ----------
  r.post(
    "/:id/end",
    ah(async (req, res) => {
      const user = me(req);
      const s = await getLiveSessionFor(user, intParam(req.params.id));
      if (s.status === "completed" && s.report) return res.json({ session: sessionPublic(s), report: s.report });
      if (s.status === "ready") throw new HttpError(409, "The interview has not started yet");
      const msgs = await liveMessages(s.id);
      const report = await ai().interviewerReport({
        target_role: s.targetRole,
        interview_type: s.interviewType,
        exchanges: exchangesOf(msgs, s.plan),
      });
      const score = typeof report.overall_score === "number" ? Math.max(0, Math.min(100, report.overall_score)) : null;
      const now = new Date();
      const [u] = await db()
        .update(liveInterviewSessions)
        .set({
          status: "completed",
          endedAt: s.endedAt ?? (s.pausedAt ?? now),
          pausedAt: null,
          report,
          overallScore: score,
          recordingsExpireAt: s.recordAudio ? new Date(now.getTime() + config().liveRecordingRetentionDays * 86_400_000) : null,
        })
        .where(eq(liveInterviewSessions.id, s.id))
        .returning();
      await audit(user.id, "live_interview_completed", `live_interview:${s.id}`, score !== null ? `score=${score}` : "not scored");
      logger.info({ event: "live_interview_completed", sessionId: s.id, overallScore: score }, "Live video interview completed");
      res.json({ session: sessionPublic(u), report });
    })
  );

  // ---------- report: scores, per-question evidence, full transcript ----------
  r.get(
    "/:id/report",
    ah(async (req, res) => {
      const s = await getLiveSessionFor(me(req), intParam(req.params.id));
      if (s.status !== "completed" || !s.report) throw new HttpError(409, "The report is available once the interview has ended");
      const msgs = await liveMessages(s.id);
      res.json({ session: sessionPublic(s), report: s.report, transcript: msgs.map((m) => messagePublic(m, true)) });
    })
  );

  // ---------- interviewer voice (server TTS; 503 -> the browser uses its own voice) ----------
  r.post(
    "/:id/messages/:mid/speech",
    ah(async (req, res) => {
      const s = await getLiveSessionFor(me(req), intParam(req.params.id));
      const mid = intParam(req.params.mid, "message_id");
      const [m] = await db().select().from(liveInterviewMessages).where(and(eq(liveInterviewMessages.id, mid), eq(liveInterviewMessages.sessionId, s.id))).limit(1);
      if (!m || m.role !== "interviewer") throw new HttpError(404, "Interviewer message not found");
      const { audio, contentType } = await ai().tts(m.text);
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.type(contentType).send(audio);
    })
  );

  // ---------- answer audio playback (owner only, consented recordings only) ----------
  r.get(
    "/:id/messages/:mid/audio",
    ah(async (req, res, next) => {
      const s = await getLiveSessionFor(me(req), intParam(req.params.id));
      const mid = intParam(req.params.mid, "message_id");
      const [m] = await db().select().from(liveInterviewMessages).where(and(eq(liveInterviewMessages.id, mid), eq(liveInterviewMessages.sessionId, s.id))).limit(1);
      const full = m && m.role === "candidate" ? storedAudio(m.audioPath) : null;
      if (!full) throw new HttpError(404, "Recording not found");
      res.setHeader("Cache-Control", "private, no-store");
      await sendStoredFile(res, next, full, { contentType: "audio/wav", notFoundMessage: "Recording not found" });
    })
  );

  // ---------- privacy: delete recordings now, or the whole interview ----------
  r.delete(
    "/:id/recordings",
    ah(async (req, res) => {
      const user = me(req);
      const s = await getLiveSessionFor(user, intParam(req.params.id));
      const n = await deleteSessionRecordings(s.id);
      await audit(user.id, "live_interview_recordings_deleted", `live_interview:${s.id}`, `${n} file(s)`);
      res.json({ deleted: n });
    })
  );
  r.delete(
    "/:id",
    ah(async (req, res) => {
      const user = me(req);
      const s = await getLiveSessionFor(user, intParam(req.params.id));
      await deleteSessionRecordings(s.id);
      await db().delete(liveInterviewSessions).where(eq(liveInterviewSessions.id, s.id));
      await audit(user.id, "live_interview_deleted", `live_interview:${s.id}`, "");
      res.json({ deleted: true });
    })
  );

  return r;
}

/** Pair each real answer with the question it answered, for the report. Meta turns ("could you repeat?") are excluded. */
export function exchangesOf(msgs: LiveMessage[], plan: LivePlan) {
  const out: Array<{ question: string; topic: string; kind: string; answer: string; analysis: Json | null; delivery: Json | null }> = [];
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role !== "candidate" || (m.kind !== "answer" && m.kind !== "skip")) continue;
    const q = originalQuestionBefore(msgs, i);
    const topic = plan.topics[m.topicIndex];
    out.push({
      question: q,
      topic: topic?.title ?? "",
      kind: topic?.kind ?? "",
      answer: m.kind === "skip" ? "" : m.text,
      analysis: (m.analysis as Json) ?? null,
      delivery: (m.delivery as Json) ?? null,
    });
  }
  return out;
}
