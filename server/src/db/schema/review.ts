/**
 * Candidate practice, reviewer workflow and persisted Speech-QA results.
 *
 * Design notes
 * - practice_attempts: one row per answer a candidate submits against a question-bank item. Scores are the
 *   evaluator's output (LLM or deterministic fallback, recorded in evaluation_mode), never hand-filled.
 * - reviewer_assignments: reviewer <-> candidate. A reviewer can only open candidates they are assigned to;
 *   admins see everyone. This replaces the earlier "any reviewer sees every session" rule.
 * - candidate_reviews: one review status per candidate (the latest decision), with who set it.
 * - candidate_notes: internal staff notes; never returned to the candidate.
 */
import { sql } from "drizzle-orm";
import { check, doublePrecision, index, integer, jsonb, pgTable, text, unique, varchar } from "drizzle-orm/pg-core";
import { createdAt, id, updatedAt } from "./_shared.js";
import { users } from "./auth.js";
import { questionBank } from "./candidate.js";

export const practiceAttempts = pgTable(
  "practice_attempts",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    questionId: integer("question_id")
      .notNull()
      .references(() => questionBank.id, { onDelete: "cascade" }),
    answerText: text("answer_text").notNull(),
    /** typed | audio */
    source: varchar("source", { length: 20 }).notNull().default("typed"),
    overallScore: doublePrecision("overall_score").notNull(),
    technicalScore: doublePrecision("technical_score").notNull(),
    communicationScore: doublePrecision("communication_score").notNull(),
    rubricScores: jsonb("rubric_scores").$type<Record<string, number>>().notNull().default({}),
    correctConcepts: jsonb("correct_concepts").$type<string[]>().notNull().default([]),
    missingConcepts: jsonb("missing_concepts").$type<string[]>().notNull().default([]),
    incorrectStatements: jsonb("incorrect_statements").$type<string[]>().notNull().default([]),
    feedback: text("feedback").notNull().default(""),
    suggestedAnswer: text("suggested_answer").notNull().default(""),
    evaluationMode: varchar("evaluation_mode", { length: 40 }).notNull().default("deterministic"),
    modelIdentifier: varchar("model_identifier", { length: 120 }).notNull().default(""),
    durationS: doublePrecision("duration_s"),
    createdAt: createdAt(),
  },
  (t) => [
    index("ix_practice_attempts_user_id").on(t.userId),
    index("ix_practice_attempts_question_id").on(t.questionId),
    check("practice_attempts_source_check", sql`${t.source} in ('typed','audio')`),
    check(
      "practice_attempts_score_check",
      sql`${t.overallScore} between 0 and 100 and ${t.technicalScore} between 0 and 100 and ${t.communicationScore} between 0 and 100`
    ),
  ]
);

export const reviewerAssignments = pgTable(
  "reviewer_assignments",
  {
    id: id(),
    reviewerId: integer("reviewer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    candidateId: integer("candidate_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assignedBy: integer("assigned_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("uq_reviewer_candidate").on(t.reviewerId, t.candidateId),
    index("ix_reviewer_assignments_candidate_id").on(t.candidateId),
    check("reviewer_assignments_distinct_check", sql`${t.reviewerId} <> ${t.candidateId}`),
  ]
);

export const REVIEW_STATUSES = ["not_reviewed", "in_review", "needs_practice", "ready", "shortlisted", "rejected"] as const;

export const candidateReviews = pgTable(
  "candidate_reviews",
  {
    id: id(),
    candidateId: integer("candidate_id")
      .notNull()
      .unique("uq_candidate_reviews_candidate")
      .references(() => users.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 30 }).notNull().default("not_reviewed"),
    updatedBy: integer("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "candidate_reviews_status_check",
      sql.raw(`status in (${REVIEW_STATUSES.map((s) => `'${s}'`).join(",")})`)
    ),
  ]
);

export const candidateNotes = pgTable(
  "candidate_notes",
  {
    id: id(),
    candidateId: integer("candidate_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    authorId: integer("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** note = free-form comment; evaluation = structured assessment with optional ratings */
    kind: varchar("kind", { length: 20 }).notNull().default("note"),
    body: text("body").notNull(),
    ratings: jsonb("ratings").$type<Record<string, number>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ix_candidate_notes_candidate_id").on(t.candidateId),
    check("candidate_notes_kind_check", sql`${t.kind} in ('note','evaluation')`),
  ]
);
