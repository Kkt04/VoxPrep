/**
 * Interview helpers ported from backend/app/api/routers/interviews.py:
 * serializers (_turn_dict / _session_dict), ownership (_get_session_for) and _registered_asr_config.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import { db, type Tx } from "../db/client.js";
import {
  interviewBookmarks,
  interviewNotes,
  interviewSessions,
  interviewTurns,
  models,
  modelVersions,
} from "../db/schema/index.js";
import type { AuthUser } from "../lib/auth.js";
import { isAssigned } from "../lib/access.js";
import { HttpError, iso, round } from "../lib/http.js";
import { hasStoredFile, readStoredBytes } from "../lib/storage.js";
import { ai } from "./aiClient.js";

export type SessionRow = typeof interviewSessions.$inferSelect;
export type TurnRow = typeof interviewTurns.$inferSelect;
export type NoteRow = typeof interviewNotes.$inferSelect;
export type BookmarkRow = typeof interviewBookmarks.$inferSelect;

export const ALLOWED_AUDIO_EXT = new Set([".wav", ".flac", ".mp3"]);
export const VALID_MODES = new Set([
  "technical",
  "project_deep_dive",
  "dsa",
  "hr",
  "system_design",
  "resume_based",
  "stress",
  "rapid_fire",
]);
export const RUBRIC_KEYS = [
  "technical_correctness",
  "relevance",
  "completeness",
  "conceptual_understanding",
  "logical_reasoning",
  "problem_solving",
  "explanation_quality",
  "communication_clarity",
];

/** Storage ref of an audio file if it exists, else null. */
export function storedAudio(p: string | null | undefined): string | null {
  return p && hasStoredFile(p) ? p : null;
}

/** Enabled registered model version for this provider (baseline first, then newest). Falls back to adapter defaults. */
export async function registeredAsrConfig(provider: string, tx?: Tx): Promise<{ cfg: Record<string, unknown>; label: string }> {
  const [row] = await (tx ?? db())
    .select({ id: modelVersions.id, config: modelVersions.config })
    .from(modelVersions)
    .innerJoin(models, eq(modelVersions.modelId, models.id))
    .where(and(eq(models.provider, provider), eq(modelVersions.enabled, true)))
    .orderBy(desc(modelVersions.isBaseline), desc(modelVersions.id))
    .limit(1);
  if (!row) return { cfg: {}, label: provider };
  return { cfg: { ...(row.config ?? {}) }, label: `${provider}#v${row.id}`.slice(0, 40) };
}

/**
 * 404 unless the user owns the session. Where allowed (allowReviewer), admins may read any session and reviewers
 * only sessions of candidates assigned to them (reviewer_assignments).
 */
export async function getSessionFor(user: AuthUser, sessionId: number, allowReviewer = false, tx?: Tx): Promise<SessionRow> {
  const [s] = await (tx ?? db()).select().from(interviewSessions).where(eq(interviewSessions.id, sessionId)).limit(1);
  if (!s) throw new HttpError(404, "Interview session not found");
  if (s.userId === user.id) return s;
  if (allowReviewer && user.role === "admin") return s;
  if (allowReviewer && user.role === "reviewer" && (await isAssigned(user.id, s.userId, tx))) return s;
  throw new HttpError(404, "Interview session not found");
}

export async function sessionTurns(sessionId: number, tx?: Tx): Promise<TurnRow[]> {
  return (tx ?? db()).select().from(interviewTurns).where(eq(interviewTurns.sessionId, sessionId)).orderBy(asc(interviewTurns.turnIndex));
}

async function waveformPeaks(audioPath: string | null): Promise<number[]> {
  const full = storedAudio(audioPath);
  if (!full) return [];
  try {
    const file = await readStoredBytes(full);
    if (!file) return [];
    return await ai().waveform(file.buf, file.filename, 120);
  } catch {
    return [];
  }
}

export async function turnDict(
  t: TurnRow,
  opts: { includeWaveform?: boolean; bookmarks?: Map<number, BookmarkRow>; notes?: Map<number, NoteRow[]> } = {}
): Promise<Record<string, unknown>> {
  const waveform = opts.includeWaveform ? await waveformPeaks(t.audioPath) : [];
  const bm = opts.bookmarks?.get(t.id);
  const notes = opts.notes?.get(t.id) ?? [];
  return {
    id: t.id,
    session_id: t.sessionId,
    turn_index: t.turnIndex,
    is_followup: t.isFollowup,
    parent_turn_id: t.parentTurnId,
    interview_mode: t.interviewMode,
    question_text: t.questionText,
    topic: t.topic,
    difficulty: t.difficulty,
    grounded_in: t.groundedIn,
    expected_concepts: t.expectedConcepts,
    answer_text: t.answerText,
    has_audio: storedAudio(t.audioPath) !== null,
    audio_filename: t.audioFilename,
    audio_duration_s: t.audioDurationS,
    transcript_text: t.transcriptText,
    reference_transcript: t.referenceTranscript,
    asr_provider: t.asrProvider,
    wer: t.wer,
    cer: t.cer,
    speaking_rate_wpm: t.speakingRateWpm,
    speech_duration_s: t.speechDurationS,
    silence_duration_s: t.silenceDurationS,
    filler_count: t.fillerCount,
    filler_words: t.fillerWords,
    repeated_phrases: t.repeatedPhrases,
    avg_pause_s: t.avgPauseS,
    audio_quality_status: t.audioQualityStatus,
    audio_analysis: t.audioAnalysis,
    word_timestamps: t.wordTimestamps,
    waveform_peaks: waveform,
    technical_score: t.technicalScore,
    communication_score: t.communicationScore,
    overall_score: t.overallScore,
    rubric_scores: t.rubricScores,
    correct_concepts: t.correctConcepts,
    missing_concepts: t.missingConcepts,
    incorrect_statements: t.incorrectStatements,
    explanation_gap: t.explanationGap,
    transcript_evidence: t.transcriptEvidence,
    suggested_answer: t.suggestedAnswer,
    feedback: t.feedback,
    prompt_version: t.promptVersion,
    model_identifier: t.modelIdentifier,
    evaluation_mode: t.evaluationMode,
    evaluation_status: t.evaluationStatus,
    evaluation_error: t.evaluationError,
    evaluation_details: t.evaluationDetails,
    evaluated_at: iso(t.evaluatedAt),
    human_review_score: t.humanReviewScore,
    human_review_comment: t.humanReviewComment,
    bookmarked: !!bm,
    needs_revision: bm ? bm.needsRevision : false,
    notes: notes.map((n) => ({ id: n.id, timestamp_s: n.timestampS, note_text: n.noteText, created_at: iso(n.createdAt) })),
    created_at: iso(t.createdAt),
    answered_at: iso(t.answeredAt),
  };
}

type TurnSummary = Pick<TurnRow, "answeredAt" | "audioPath">;

export function sessionBase(s: SessionRow, turns: TurnSummary[]): Record<string, unknown> {
  return {
    id: s.id,
    user_id: s.userId,
    title: s.title,
    target_role: s.targetRole,
    difficulty: s.difficulty,
    status: s.status,
    modes: s.modes,
    interviewer_persona: s.interviewerPersona,
    interview_language: s.interviewLanguage,
    planned_duration_minutes: s.plannedDurationMinutes,
    rubric_version: s.rubricVersion,
    prompt_version: s.promptVersion,
    resume_id: s.resumeId,
    job_description_id: s.jobDescriptionId,
    evaluation_mode: s.evaluationMode,
    started_at: iso(s.startedAt),
    completed_at: iso(s.completedAt),
    duration_s: round(Number(s.durationS ?? 0), 1),
    overall_score: s.overallScore,
    technical_score: s.technicalScore,
    communication_score: s.communicationScore,
    report_summary: s.reportSummary,
    strengths: s.strengths,
    improvements: s.improvements,
    recommended_topics: s.recommendedTopics,
    skill_scores: s.skillScores,
    question_count: turns.length,
    answered_count: turns.filter((t) => t.answeredAt !== null).length,
    has_recording: turns.some((t) => !!t.audioPath),
  };
}

/** _session_dict(include_turns=True): turns with waveform peaks plus the session's bookmarks and notes (as Python). */
export async function sessionDetail(s: SessionRow, tx?: Tx): Promise<Record<string, unknown> & { turns: Record<string, unknown>[] }> {
  const d = tx ?? db();
  const [turns, bms, notes] = await Promise.all([
    sessionTurns(s.id, tx),
    d.select().from(interviewBookmarks).where(eq(interviewBookmarks.sessionId, s.id)),
    d.select().from(interviewNotes).where(eq(interviewNotes.sessionId, s.id)).orderBy(asc(interviewNotes.timestampS), asc(interviewNotes.id)),
  ]);
  const bmMap = new Map<number, BookmarkRow>();
  for (const b of bms) bmMap.set(b.turnId, b);
  const notesMap = new Map<number, NoteRow[]>();
  for (const n of notes) {
    const arr = notesMap.get(n.turnId) ?? [];
    arr.push(n);
    notesMap.set(n.turnId, arr);
  }
  const turnDicts = await Promise.all(turns.map((t) => turnDict(t, { includeWaveform: true, bookmarks: bmMap, notes: notesMap })));
  return { ...sessionBase(s, turns), turns: turnDicts };
}

/** Python str() of a float column value (70.0 -> "70.0", None -> "None"), for the markdown report. */
export function pyFloat(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (typeof v === "number") return Number.isInteger(v) ? v.toFixed(1) : String(v);
  return String(v);
}
export const pyStr = (v: unknown): string => (v === null || v === undefined ? "None" : String(v));
