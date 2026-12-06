import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  varchar,
} from "drizzle-orm/pg-core";
import { createdAt, id, tsNullable, updatedAt } from "./_shared.js";
import { users } from "./auth.js";
import { jobDescriptions, resumeDocuments } from "./candidate.js";

export type InterviewModeSpec = { mode: string; count: number; duration_minutes: number };

/** InterviewSessions; InterviewModes are the `modes` JSON array (mode, count, duration) on the session. */
export const interviewSessions = pgTable(
  "interview_sessions",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    targetRole: varchar("target_role", { length: 140 }).notNull().default("Software Engineer"),
    difficulty: varchar("difficulty", { length: 30 }).notNull().default("intermediate"),
    status: varchar("status", { length: 30 }).notNull().default("in_progress"),
    modes: jsonb("modes").$type<InterviewModeSpec[]>().notNull().default([]),
    interviewerPersona: varchar("interviewer_persona", { length: 60 }).notNull().default("structured_panel"),
    interviewLanguage: varchar("interview_language", { length: 40 }).notNull().default("English"),
    plannedDurationMinutes: integer("planned_duration_minutes").notNull().default(20),
    rubricVersion: varchar("rubric_version", { length: 40 }).notNull().default("v2.0"),
    promptVersion: varchar("prompt_version", { length: 40 }).notNull().default("v2.0"),
    resumeId: integer("resume_id").references(() => resumeDocuments.id, { onDelete: "set null" }),
    jobDescriptionId: integer("job_description_id").references(() => jobDescriptions.id, { onDelete: "set null" }),
    evaluationMode: varchar("evaluation_mode", { length: 40 }).notNull().default("pending"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    completedAt: tsNullable("completed_at"),
    durationS: doublePrecision("duration_s").notNull().default(0),
    overallScore: doublePrecision("overall_score"),
    technicalScore: doublePrecision("technical_score"),
    communicationScore: doublePrecision("communication_score"),
    reportSummary: text("report_summary").notNull().default(""),
    strengths: jsonb("strengths").$type<string[]>().notNull().default([]),
    improvements: jsonb("improvements").$type<string[]>().notNull().default([]),
    recommendedTopics: jsonb("recommended_topics").$type<string[]>().notNull().default([]),
    skillScores: jsonb("skill_scores").$type<Record<string, number>>().notNull().default({}),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ix_interview_sessions_user_id").on(t.userId),
    index("ix_interview_sessions_status").on(t.status),
    check("interview_sessions_status_check", sql`${t.status} in ('in_progress','completed')`),
    check("interview_sessions_difficulty_check", sql`${t.difficulty} in ('easy','intermediate','hard')`),
  ]
);

/**
 * One row per interview question. Holds InterviewQuestions, InterviewResponses, AudioRecordings (path/metadata),
 * Transcriptions (ASR + verified reference, WER/CER), AnswerEvaluations (rubric, evidence, provenance),
 * SpeechMetrics and AudioQualityReports (audio_analysis JSON) for that question.
 */
export const interviewTurns = pgTable(
  "interview_turns",
  {
    id: id(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => interviewSessions.id, { onDelete: "cascade" }),
    turnIndex: integer("turn_index").notNull(),
    isFollowup: boolean("is_followup").notNull().default(false),
    parentTurnId: integer("parent_turn_id").references((): AnyPgColumn => interviewTurns.id, { onDelete: "set null" }),
    interviewMode: varchar("interview_mode", { length: 40 }).notNull().default("technical"),
    questionText: text("question_text").notNull(),
    topic: varchar("topic", { length: 120 }).notNull().default("General"),
    difficulty: varchar("difficulty", { length: 30 }).notNull().default("intermediate"),
    groundedIn: varchar("grounded_in", { length: 255 }).notNull().default(""),
    expectedConcepts: jsonb("expected_concepts").$type<string[]>().notNull().default([]),
    answerText: text("answer_text").notNull().default(""),
    audioPath: varchar("audio_path", { length: 500 }),
    audioFilename: varchar("audio_filename", { length: 255 }),
    audioDurationS: doublePrecision("audio_duration_s"),
    transcriptText: text("transcript_text").notNull().default(""),
    referenceTranscript: text("reference_transcript"),
    asrProvider: varchar("asr_provider", { length: 40 }).notNull().default(""),
    wer: doublePrecision("wer"),
    cer: doublePrecision("cer"),
    speakingRateWpm: doublePrecision("speaking_rate_wpm"),
    speechDurationS: doublePrecision("speech_duration_s"),
    silenceDurationS: doublePrecision("silence_duration_s"),
    fillerCount: integer("filler_count").notNull().default(0),
    fillerWords: jsonb("filler_words").$type<Record<string, number>>().notNull().default({}),
    repeatedPhrases: jsonb("repeated_phrases").$type<Record<string, number>>().notNull().default({}),
    avgPauseS: doublePrecision("avg_pause_s"),
    audioQualityStatus: varchar("audio_quality_status", { length: 20 }).notNull().default("unknown"),
    audioAnalysis: jsonb("audio_analysis").$type<Record<string, unknown>>().notNull().default({}),
    wordTimestamps: jsonb("word_timestamps")
      .$type<Array<{ word: string; start_s: number; end_s: number; alignment: string }>>()
      .notNull()
      .default([]),
    technicalScore: doublePrecision("technical_score"),
    communicationScore: doublePrecision("communication_score"),
    overallScore: doublePrecision("overall_score"),
    rubricScores: jsonb("rubric_scores").$type<Record<string, number>>().notNull().default({}),
    correctConcepts: jsonb("correct_concepts").$type<string[]>().notNull().default([]),
    missingConcepts: jsonb("missing_concepts").$type<string[]>().notNull().default([]),
    incorrectStatements: jsonb("incorrect_statements").$type<string[]>().notNull().default([]),
    explanationGap: text("explanation_gap").notNull().default(""),
    transcriptEvidence: jsonb("transcript_evidence").$type<string[]>().notNull().default([]),
    suggestedAnswer: text("suggested_answer").notNull().default(""),
    feedback: text("feedback").notNull().default(""),
    promptVersion: varchar("prompt_version", { length: 40 }).notNull().default("v2.0"),
    modelIdentifier: varchar("model_identifier", { length: 80 }).notNull().default(""),
    evaluationMode: varchar("evaluation_mode", { length: 40 }).notNull().default("pending"),
    /** pending (not answered) | evaluated | failed (answer saved, judge unavailable: retry) | needs_answer (no transcript). */
    evaluationStatus: varchar("evaluation_status", { length: 20 }).notNull().default("pending"),
    evaluationError: text("evaluation_error").notNull().default(""),
    /** Judge output: criteria with reasons, verdict, strengths, improvements, confidence, provider/model. */
    evaluationDetails: jsonb("evaluation_details").$type<Record<string, unknown>>().notNull().default({}),
    evaluatedAt: tsNullable("evaluated_at"),
    humanReviewScore: doublePrecision("human_review_score"),
    humanReviewerId: integer("human_reviewer_id").references(() => users.id, { onDelete: "set null" }),
    humanReviewComment: text("human_review_comment").notNull().default(""),
    createdAt: createdAt(),
    answeredAt: tsNullable("answered_at"),
  },
  (t) => [
    index("ix_interview_turns_session_id").on(t.sessionId),
    unique("uq_session_turn_index").on(t.sessionId, t.turnIndex),
    check("interview_turns_human_score_check", sql`${t.humanReviewScore} is null or (${t.humanReviewScore} between 0 and 100)`),
    check(
      "interview_turns_scores_check",
      sql`(${t.technicalScore} is null or ${t.technicalScore} between 0 and 100) and (${t.communicationScore} is null or ${t.communicationScore} between 0 and 100)`
    ),
  ]
);

export const interviewBookmarks = pgTable(
  "interview_bookmarks",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: integer("session_id")
      .notNull()
      .references(() => interviewSessions.id, { onDelete: "cascade" }),
    turnId: integer("turn_id")
      .notNull()
      .references(() => interviewTurns.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 120 }).notNull().default("Key Answer"),
    needsRevision: boolean("needs_revision").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    unique("uq_user_turn_bookmark").on(t.userId, t.turnId),
    index("ix_interview_bookmarks_session_id").on(t.sessionId),
  ]
);

export const interviewNotes = pgTable(
  "interview_notes",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: integer("session_id")
      .notNull()
      .references(() => interviewSessions.id, { onDelete: "cascade" }),
    turnId: integer("turn_id")
      .notNull()
      .references(() => interviewTurns.id, { onDelete: "cascade" }),
    timestampS: doublePrecision("timestamp_s").notNull().default(0),
    noteText: text("note_text").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("ix_interview_notes_session_id").on(t.sessionId), index("ix_interview_notes_turn_id").on(t.turnId)]
);
