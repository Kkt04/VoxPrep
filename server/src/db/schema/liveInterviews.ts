import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  varchar,
} from "drizzle-orm/pg-core";
import { createdAt, id, tsNullable, updatedAt } from "./_shared.js";
import { users } from "./auth.js";
import { resumeDocuments } from "./candidate.js";

export type LiveTopic = {
  id: string;
  title: string;
  kind: string;
  grounded_in: string;
  source: string;
  opening_question: string;
  variants: Record<string, string>;
  expected_concepts: string[];
  max_followups: number;
};
export type LivePlan = {
  topics: LiveTopic[];
  greeting: string;
  format_explanation: string;
  closing: string;
  mode: string;
  model_identifier: string;
  note: string;
};

/**
 * A real-time, spoken AI video interview. The plan (personalised topics) is generated before the room opens.
 * The interviewer's private per-answer analysis lives on live_interview_messages.analysis and is only exposed
 * in the report after the interview ends.
 */
export const liveInterviewSessions = pgTable(
  "live_interview_sessions",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 20 }).notNull().default("ready"),
    title: varchar("title", { length: 200 }).notNull(),
    targetRole: varchar("target_role", { length: 140 }).notNull(),
    interviewType: varchar("interview_type", { length: 20 }).notNull().default("mixed"),
    difficulty: varchar("difficulty", { length: 20 }).notNull().default("intermediate"),
    durationMinutes: integer("duration_minutes").notNull().default(15),
    resumeId: integer("resume_id").references(() => resumeDocuments.id, { onDelete: "set null" }),
    focusSkills: jsonb("focus_skills").$type<string[]>().notNull().default([]),
    areasOfInterest: jsonb("areas_of_interest").$type<string[]>().notNull().default([]),
    /** Candidate explicitly agreed to have their answer audio stored for replay. Video is never stored. */
    recordAudio: boolean("record_audio").notNull().default(false),
    consentAt: tsNullable("consent_at"),
    contextSummary: jsonb("context_summary").$type<Record<string, unknown>>().notNull().default({}),
    plan: jsonb("plan").$type<LivePlan>().notNull(),
    engineMode: varchar("engine_mode", { length: 30 }).notNull().default("heuristic"),
    currentTopicIndex: integer("current_topic_index").notNull().default(0),
    followupsOnTopic: integer("followups_on_topic").notNull().default(0),
    difficultyLevel: integer("difficulty_level").notNull().default(2),
    consecutiveEmpty: integer("consecutive_empty").notNull().default(0),
    startedAt: tsNullable("started_at"),
    pausedAt: tsNullable("paused_at"),
    pausedTotalS: doublePrecision("paused_total_s").notNull().default(0),
    endedAt: tsNullable("ended_at"),
    report: jsonb("report").$type<Record<string, unknown>>(),
    overallScore: doublePrecision("overall_score"),
    recordingsExpireAt: tsNullable("recordings_expire_at"),
    recordingsDeletedAt: tsNullable("recordings_deleted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ix_live_interview_sessions_user_id").on(t.userId),
    check("live_interview_status_check", sql`${t.status} in ('ready','active','paused','closing','completed')`),
    check("live_interview_type_check", sql`${t.interviewType} in ('hr','technical','behavioral','project','mixed')`),
    check("live_interview_difficulty_check", sql`${t.difficulty} in ('beginner','intermediate','advanced')`),
    check("live_interview_duration_check", sql`${t.durationMinutes} between 5 and 60`),
    check("live_interview_level_check", sql`${t.difficultyLevel} between 1 and 3`),
    check("live_interview_score_check", sql`${t.overallScore} is null or ${t.overallScore} between 0 and 100`),
  ]
);

export const liveInterviewMessages = pgTable(
  "live_interview_messages",
  {
    id: id(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => liveInterviewSessions.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    role: varchar("role", { length: 20 }).notNull(),
    /** interviewer: opening | question | followup | clarify | repeat | closing; candidate: answer | skip */
    kind: varchar("kind", { length: 20 }).notNull(),
    text: text("text").notNull(),
    topicIndex: integer("topic_index").notNull().default(0),
    /** Private interviewer analysis of a candidate answer; never returned while the interview is running. */
    analysis: jsonb("analysis").$type<Record<string, unknown>>(),
    followupExpected: jsonb("followup_expected").$type<string[]>().notNull().default([]),
    transcriptSource: varchar("transcript_source", { length: 40 }).notNull().default(""),
    audioPath: varchar("audio_path", { length: 500 }),
    audioDurationS: doublePrecision("audio_duration_s"),
    delivery: jsonb("delivery").$type<Record<string, unknown>>().notNull().default({}),
    engineMode: varchar("engine_mode", { length: 30 }).notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    unique("uq_live_message_seq").on(t.sessionId, t.seq),
    index("ix_live_interview_messages_session_id").on(t.sessionId),
    check("live_message_role_check", sql`${t.role} in ('interviewer','candidate')`),
  ]
);
