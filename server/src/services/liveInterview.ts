/**
 * Live AI video interviews: candidate context, serialisation, capability detection and recording retention.
 *
 * Privacy rules enforced here and in routes/liveInterviews.ts:
 * - only the session owner can read a session, its transcript, report or audio (no reviewer access)
 * - answer audio is written to disk only when the candidate consented at setup; video is never uploaded
 * - the interviewer's per-answer analysis is never serialised while the interview is running
 * - consented audio is deleted after LIVE_RECORDING_RETENTION_DAYS, or immediately on request
 */
import { and, asc, avg, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { config } from "../config.js";
import { db, type Tx } from "../db/client.js";
import {
  candidateProfiles,
  interviewSessions,
  interviewTurns,
  jobDescriptions,
  liveInterviewMessages,
  liveInterviewSessions,
  readinessProfiles,
  resumeClaims,
  resumeDocuments,
} from "../db/schema/index.js";
import type { AuthUser } from "../lib/auth.js";
import { HttpError, iso, round } from "../lib/http.js";
import { discardFile } from "../lib/storage.js";
import { ai, type InterviewerCandidate } from "./aiClient.js";
import { storedAudio } from "./interviewService.js";
import { redactContacts } from "../lib/redact.js";


export type LiveSession = typeof liveInterviewSessions.$inferSelect;
export type LiveMessage = typeof liveInterviewMessages.$inferSelect;

export const INTERVIEW_TYPES = ["hr", "technical", "behavioral", "project", "mixed"] as const;
export const DIFFICULTIES = ["beginner", "intermediate", "advanced"] as const;
export const LEVEL: Record<string, number> = { beginner: 1, intermediate: 2, advanced: 3 };

/** Owner-only access. Anyone else gets 404 so session ids cannot be probed. */
export async function getLiveSessionFor(user: AuthUser, id: number, tx?: Tx, forUpdate = false): Promise<LiveSession> {
  const q = (tx ?? db()).select().from(liveInterviewSessions).where(eq(liveInterviewSessions.id, id)).limit(1);
  const [s] = forUpdate ? await q.for("update") : await q;
  if (!s || s.userId !== user.id) throw new HttpError(404, "Video interview not found");
  return s;
}

export async function liveMessages(sessionId: number, tx?: Tx): Promise<LiveMessage[]> {
  return (tx ?? db()).select().from(liveInterviewMessages).where(eq(liveInterviewMessages.sessionId, sessionId)).orderBy(asc(liveInterviewMessages.seq));
}

/** Seconds of interview time, excluding pauses. */
export function elapsedS(s: LiveSession, now = new Date()): number {
  if (!s.startedAt) return 0;
  const end = s.endedAt ?? s.pausedAt ?? now;
  return Math.max(0, round((end.getTime() - s.startedAt.getTime()) / 1000 - Number(s.pausedTotalS ?? 0), 1));
}

export function messagePublic(m: LiveMessage, includeAnalysis = false): Record<string, unknown> {
  return {
    id: m.id,
    seq: m.seq,
    role: m.role,
    kind: m.kind,
    text: m.text,
    topic_index: m.topicIndex,
    transcript_source: m.transcriptSource || null,
    has_audio: m.role === "candidate" && storedAudio(m.audioPath) !== null,
    audio_duration_s: m.audioDurationS,
    created_at: iso(m.createdAt),
    ...(includeAnalysis ? { analysis: m.analysis, delivery: m.delivery } : {}),
  };
}

export function sessionPublic(s: LiveSession, messages?: LiveMessage[]): Record<string, unknown> {
  const topics = s.plan?.topics ?? [];
  return {
    id: s.id,
    title: s.title,
    status: s.status,
    target_role: s.targetRole,
    interview_type: s.interviewType,
    difficulty: s.difficulty,
    duration_minutes: s.durationMinutes,
    resume_id: s.resumeId,
    focus_skills: s.focusSkills,
    areas_of_interest: s.areasOfInterest,
    record_audio: s.recordAudio,
    consent_at: iso(s.consentAt),
    engine_mode: s.engineMode,
    engine_note: s.plan?.note ?? "",
    // The plan is shown before the room opens; the questions themselves stay hidden.
    topics: topics.map((t) => ({ title: t.title, kind: t.kind, grounded_in: t.grounded_in, source: t.source })),
    progress: { current_topic_index: s.currentTopicIndex, total_topics: topics.length },
    context_summary: s.contextSummary,
    started_at: iso(s.startedAt),
    paused_at: iso(s.pausedAt),
    ended_at: iso(s.endedAt),
    elapsed_s: elapsedS(s),
    overall_score: s.overallScore,
    has_report: !!s.report,
    recordings_expire_at: iso(s.recordingsExpireAt),
    recordings_deleted_at: iso(s.recordingsDeletedAt),
    created_at: iso(s.createdAt),
    ...(messages ? { messages: messages.map((m) => messagePublic(m)) } : {}),
  };
}

const uniq = (xs: Array<string | null | undefined>, max = 30) =>
  [...new Set(xs.map((x) => (x ?? "").trim()).filter(Boolean))].slice(0, max);

/**
 * Assemble the candidate's real context for personalisation, from their own records only:
 * profile, chosen (or active) resume with parsed sections and claims, readiness gaps and weak topics from
 * previous interviews. Returns the AI payload plus a small summary the UI shows as "what the interviewer knows".
 */
export async function buildCandidateContext(
  user: AuthUser,
  resumeId: number | null | undefined,
  extra: { targetRole: string; focusSkills: string[]; interests: string[]; jobDescriptionId?: number | null }
): Promise<{ candidate: InterviewerCandidate; summary: Record<string, unknown>; resumeId: number | null }> {
  const d = db();
  const [profile] = await d.select().from(candidateProfiles).where(eq(candidateProfiles.userId, user.id)).limit(1);
  let resume: typeof resumeDocuments.$inferSelect | undefined;
  if (resumeId != null) {
    [resume] = await d.select().from(resumeDocuments).where(eq(resumeDocuments.id, resumeId)).limit(1);
    if (!resume || resume.userId !== user.id) throw new HttpError(404, "Resume not found");
  } else {
    [resume] = await d
      .select()
      .from(resumeDocuments)
      .where(eq(resumeDocuments.userId, user.id))
      .orderBy(desc(resumeDocuments.isActive), desc(resumeDocuments.createdAt), desc(resumeDocuments.id))
      .limit(1);
  }
  const claims = resume
    ? await d.select().from(resumeClaims).where(eq(resumeClaims.resumeId, resume.id)).orderBy(asc(resumeClaims.id)).limit(12)
    : [];
  const [readiness] = await d.select().from(readinessProfiles).where(eq(readinessProfiles.userId, user.id)).limit(1);

  // Weak topics: lowest-scoring answered topics from classic mock interviews (avg < 60).
  const topicRows = await d
    .select({ topic: interviewTurns.topic, score: avg(interviewTurns.technicalScore) })
    .from(interviewTurns)
    .innerJoin(interviewSessions, eq(interviewTurns.sessionId, interviewSessions.id))
    .where(and(eq(interviewSessions.userId, user.id), isNotNull(interviewTurns.technicalScore)))
    .groupBy(interviewTurns.topic);
  const weakFromTurns = topicRows
    .map((r) => ({ topic: r.topic, score: Number(r.score) }))
    .filter((r) => r.score < 60 && r.topic && r.topic !== "General")
    .sort((a, b) => a.score - b.score)
    .map((r) => r.topic);
  // ...and concepts missed in the latest completed video interview.
  const [lastLive] = await d
    .select({ report: liveInterviewSessions.report })
    .from(liveInterviewSessions)
    .where(and(eq(liveInterviewSessions.userId, user.id), eq(liveInterviewSessions.status, "completed")))
    .orderBy(desc(liveInterviewSessions.endedAt))
    .limit(1);
  const lastMissing = Array.isArray(lastLive?.report?.missing_concepts) ? (lastLive.report.missing_concepts as string[]).slice(0, 3) : [];
  const weakTopics = uniq([...weakFromTurns.slice(0, 3), ...(readiness?.knowledgeGaps ?? []).slice(0, 3), ...lastMissing], 6);

  const [{ prevAvg }] = await d
    .select({ prevAvg: avg(interviewSessions.overallScore) })
    .from(interviewSessions)
    .where(and(eq(interviewSessions.userId, user.id), eq(interviewSessions.status, "completed")));

  const skills = uniq([...(resume?.parsedSkills ?? []), ...(profile?.skills ?? [])], 25);

  let job: Record<string, unknown> | undefined;
  let jdRow: typeof jobDescriptions.$inferSelect | undefined;
  if (extra.jobDescriptionId != null) {
    [jdRow] = await d.select().from(jobDescriptions).where(eq(jobDescriptions.id, extra.jobDescriptionId)).limit(1);
    if (!jdRow || jdRow.userId !== user.id) throw new HttpError(404, "Job description not found");
    const det = (jdRow.parsedDetails ?? {}) as Record<string, unknown>;
    const list = (k: string) => (Array.isArray(det[k]) ? (det[k] as unknown[]).map(String).slice(0, 12) : []);
    job = {
      title: jdRow.title,
      company: jdRow.company,
      required_skills: list("required_skills").length ? list("required_skills") : jdRow.extractedSkills.slice(0, 12),
      preferred_skills: list("preferred_skills"),
      responsibilities: list("responsibilities").length ? list("responsibilities") : jdRow.keyRequirements.slice(0, 8),
      competencies: list("competencies"),
      tools: list("tools"),
      experience_required: String(det.experience_required ?? ""),
      missing_skills: jdRow.missingSkills.slice(0, 8),
    };
  }
  const candidate: InterviewerCandidate = {
    name: user.name,
    target_role: extra.targetRole || profile?.targetRole || "Software Engineer",
    experience_level: profile?.experienceLevel ?? "",
    years_experience: Number(profile?.yearsExperience ?? 0),
    education: profile?.education ?? "",
    education_items: (resume?.parsedEducation ?? []).slice(0, 4),
    skills,
    projects: (resume?.parsedProjects ?? []).slice(0, 8),
    experience: (resume?.parsedExperience ?? []).slice(0, 8),
    achievements: (resume?.parsedAchievements ?? []).slice(0, 6),
    goals: profile?.goals ?? "",
    interests: uniq([...extra.interests, ...(profile?.preferredTopics ?? [])], 10),
    focus_skills: uniq(extra.focusSkills, 10),
    claims: claims.map((c) => ({ claim_type: c.claimType, title: c.title, claim_text: c.claimText, technologies: c.technologies })),
    resume_summary: resume?.summary ?? "",
    // The interviewer needs the resume body, not the candidate's contact details.
    resume_text: redactContacts(resume?.extractedText ?? "").slice(0, 12_000),
    weak_topics: weakTopics,
    previous_avg_score: prevAvg !== null && prevAvg !== undefined ? round(Number(prevAvg), 1) : null,
    ...(job ? { job } : {}),
  };
  const summary = {
    resume_filename: resume?.filename ?? null,
    skills: skills.slice(0, 12),
    projects: candidate.projects.length,
    experience: candidate.experience.length,
    claims: claims.length,
    has_goals: !!candidate.goals,
    weak_topics: weakTopics,
    previous_avg_score: candidate.previous_avg_score,
    job_description_id: jdRow?.id ?? null,
    job_title: jdRow ? `${jdRow.title}${jdRow.company ? ` at ${jdRow.company}` : ""}` : null,
    job_gaps: jdRow ? jdRow.missingSkills.slice(0, 8) : [],
  };
  return { candidate, summary, resumeId: resume?.id ?? null };
}

/** What the live interview can use right now. Cached briefly; never exposes secrets or model ids. */
let capCache: { at: number; value: Capabilities } | null = null;
export interface Capabilities {
  ai_service: "ok" | "unreachable";
  llm: "groq" | "heuristic";
  asr: "groq_whisper" | "faster_whisper" | "browser";
  tts: "server" | "browser";
  retention_days: number;
}
export async function capabilities(fresh = false): Promise<Capabilities> {
  if (!fresh && capCache && Date.now() - capCache.at < 30_000) return capCache.value;
  const c = config();
  let value: Capabilities;
  try {
    const h = await ai().health();
    const avail = h.asr_providers ?? {};
    const pref = c.liveAsrProvider;
    let asr: Capabilities["asr"] = "browser";
    if (pref === "groq_whisper" || pref === "faster_whisper") asr = avail[pref] ? pref : "browser";
    else if (pref === "auto") asr = avail.groq_whisper ? "groq_whisper" : avail.faster_whisper ? "faster_whisper" : "browser";
    value = {
      ai_service: "ok",
      llm: h.groq_configured ? "groq" : "heuristic",
      asr,
      tts: h.tts_configured ? "server" : "browser",
      retention_days: c.liveRecordingRetentionDays,
    };
  } catch {
    value = { ai_service: "unreachable", llm: "heuristic", asr: "browser", tts: "browser", retention_days: c.liveRecordingRetentionDays };
  }
  capCache = { at: Date.now(), value };
  return value;
}
export function resetCapabilitiesCache() {
  capCache = null;
}

/** Delete every stored answer recording of one session (files first, then the DB pointers). */
export async function deleteSessionRecordings(sessionId: number, tx?: Tx): Promise<number> {
  const d = tx ?? db();
  const rows = await d
    .select({ id: liveInterviewMessages.id, audioPath: liveInterviewMessages.audioPath })
    .from(liveInterviewMessages)
    .where(and(eq(liveInterviewMessages.sessionId, sessionId), isNotNull(liveInterviewMessages.audioPath)));
  for (const r of rows) {
    const full = storedAudio(r.audioPath);
    if (full) await discardFile(full);
  }
  if (rows.length) {
    await d.update(liveInterviewMessages).set({ audioPath: null }).where(inArray(liveInterviewMessages.id, rows.map((r) => r.id)));
  }
  await d.update(liveInterviewSessions).set({ recordingsDeletedAt: new Date() }).where(eq(liveInterviewSessions.id, sessionId));
  return rows.length;
}

/** Retention job: remove consented recordings whose retention window has passed. Safe to run repeatedly. */
export async function purgeExpiredLiveRecordings(now = new Date()): Promise<number> {
  const expired = await db()
    .select({ id: liveInterviewSessions.id })
    .from(liveInterviewSessions)
    .where(and(isNotNull(liveInterviewSessions.recordingsExpireAt), lt(liveInterviewSessions.recordingsExpireAt, now), isNull(liveInterviewSessions.recordingsDeletedAt)));
  let n = 0;
  for (const s of expired) n += await deleteSessionRecordings(s.id);
  return n;
}
