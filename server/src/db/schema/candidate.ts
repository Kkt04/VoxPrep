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
  varchar,
} from "drizzle-orm/pg-core";
import { createdAt, id, tsNullable, updatedAt } from "./_shared.js";
import { users } from "./auth.js";

export const candidateProfiles = pgTable("candidate_profiles", {
  id: id(),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  headline: varchar("headline", { length: 200 }).notNull().default(""),
  targetRole: varchar("target_role", { length: 140 }).notNull().default(""),
  experienceLevel: varchar("experience_level", { length: 40 }).notNull().default("intermediate"),
  yearsExperience: doublePrecision("years_experience").notNull().default(0),
  education: varchar("education", { length: 200 }).notNull().default(""),
  location: varchar("location", { length: 120 }).notNull().default(""),
  bio: text("bio").notNull().default(""),
  skills: jsonb("skills").$type<string[]>().notNull().default([]),
  preferredTopics: jsonb("preferred_topics").$type<string[]>().notNull().default([]),
  preferredLanguages: jsonb("preferred_languages").$type<string[]>().notNull().default([]),
  targetCompanies: jsonb("target_companies").$type<string[]>().notNull().default([]),
  goals: text("goals").notNull().default(""),
  readinessCompleted: boolean("readiness_completed").notNull().default(false),
  githubUrl: varchar("github_url", { length: 255 }).notNull().default(""),
  linkedinUrl: varchar("linkedin_url", { length: 255 }).notNull().default(""),
  /** Structured details imported from a resume and confirmed by the candidate (phone, university, projects, ...). */
  resumeDetails: jsonb("resume_details").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: updatedAt(),
});

export const resumeDocuments = pgTable(
  "resume_documents",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    filename: varchar("filename", { length: 255 }).notNull(),
    storagePath: varchar("storage_path", { length: 500 }).notNull(),
    fileSize: integer("file_size").notNull(),
    mimeType: varchar("mime_type", { length: 120 }).notNull().default("application/octet-stream"),
    extractedText: text("extracted_text").notNull().default(""),
    parsedSkills: jsonb("parsed_skills").$type<string[]>().notNull().default([]),
    parsedProjects: jsonb("parsed_projects").$type<string[]>().notNull().default([]),
    parsedExperience: jsonb("parsed_experience").$type<string[]>().notNull().default([]),
    parsedEducation: jsonb("parsed_education").$type<string[]>().notNull().default([]),
    parsedAchievements: jsonb("parsed_achievements").$type<string[]>().notNull().default([]),
    summary: text("summary").notNull().default(""),
    /** Profile fields extracted from this resume (suggestions; applied only after the candidate confirms). */
    parsedProfile: jsonb("parsed_profile").$type<Record<string, unknown>>().notNull().default({}),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("ix_resume_documents_user_id").on(t.userId)]
);

export const resumeClaims = pgTable(
  "resume_claims",
  {
    id: id(),
    resumeId: integer("resume_id")
      .notNull()
      .references(() => resumeDocuments.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    claimType: varchar("claim_type", { length: 40 }).notNull().default("project"),
    title: varchar("title", { length: 200 }).notNull().default(""),
    claimText: text("claim_text").notNull(),
    technologies: jsonb("technologies").$type<string[]>().notNull().default([]),
    quantifiedImpact: varchar("quantified_impact", { length: 255 }).notNull().default(""),
    practicedCount: integer("practiced_count").notNull().default(0),
    verifiedExplained: boolean("verified_explained").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("ix_resume_claims_resume_id").on(t.resumeId), index("ix_resume_claims_user_id").on(t.userId)]
);

export const jobDescriptions = pgTable(
  "job_descriptions",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 180 }).notNull(),
    company: varchar("company", { length: 140 }).notNull().default(""),
    rawText: text("raw_text").notNull(),
    extractedSkills: jsonb("extracted_skills").$type<string[]>().notNull().default([]),
    keyRequirements: jsonb("key_requirements").$type<string[]>().notNull().default([]),
    matchedSkills: jsonb("matched_skills").$type<string[]>().notNull().default([]),
    missingSkills: jsonb("missing_skills").$type<string[]>().notNull().default([]),
    matchScore: doublePrecision("match_score"),
    analysisSummary: text("analysis_summary").notNull().default(""),
    analysisMode: varchar("analysis_mode", { length: 40 }).notNull().default("pending"),
    /** Structured extraction: required/preferred skills, responsibilities, tools, competencies, experience, ... */
    parsedDetails: jsonb("parsed_details").$type<Record<string, unknown>>().notNull().default({}),
    sourceType: varchar("source_type", { length: 20 }).notNull().default("text"),
    sourceFilename: varchar("source_filename", { length: 255 }).notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("ix_job_descriptions_user_id").on(t.userId)]
);

export const questionBank = pgTable(
  "question_bank",
  {
    id: id(),
    topic: varchar("topic", { length: 120 }).notNull(),
    difficulty: varchar("difficulty", { length: 30 }).notNull().default("intermediate"),
    category: varchar("category", { length: 40 }).notNull().default("technical"),
    questionText: text("question_text").notNull(),
    expectedPoints: jsonb("expected_points").$type<string[]>().notNull().default([]),
    /** Model answer written by an admin; used as evaluation context, shown to candidates only after they answer. */
    expectedAnswer: text("expected_answer").notNull().default(""),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    source: varchar("source", { length: 30 }).notNull().default("system"),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    /** Soft delete: archived questions are hidden from candidates but keep their attempt history. */
    archivedAt: tsNullable("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ix_question_bank_topic").on(t.topic),
    index("ix_question_bank_difficulty").on(t.difficulty),
    index("ix_question_bank_category").on(t.category),
  ]
);

/** ReadinessAssessments + AssessmentResponses: responses are stored as a JSON document per assessment. */
export const readinessAssessments = pgTable(
  "readiness_assessments",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 30 }).notNull().default("in_progress"),
    currentStep: integer("current_step").notNull().default(1),
    responses: jsonb("responses").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    completedAt: tsNullable("completed_at"),
  },
  (t) => [
    index("ix_readiness_assessments_user_id").on(t.userId),
    check("readiness_assessments_status_check", sql`${t.status} in ('in_progress','completed')`),
  ]
);

export const readinessProfiles = pgTable("readiness_profiles", {
  id: id(),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  assessmentId: integer("assessment_id")
    .notNull()
    .references(() => readinessAssessments.id, { onDelete: "cascade" }),
  selfReportedSkills: jsonb("self_reported_skills").$type<string[]>().notNull().default([]),
  confidenceMap: jsonb("confidence_map").$type<Record<string, number>>().notNull().default({}),
  objectiveQuizScore: doublePrecision("objective_quiz_score").notNull().default(0),
  strongestAreas: jsonb("strongest_areas").$type<string[]>().notNull().default([]),
  knowledgeGaps: jsonb("knowledge_gaps").$type<string[]>().notNull().default([]),
  communicationStrengths: jsonb("communication_strengths").$type<string[]>().notNull().default([]),
  improvementAreas: jsonb("improvement_areas").$type<string[]>().notNull().default([]),
  recommendedDifficulty: varchar("recommended_difficulty", { length: 30 }).notNull().default("intermediate"),
  suggestedModes: jsonb("suggested_modes").$type<string[]>().notNull().default([]),
  recommendedTopics: jsonb("recommended_topics").$type<string[]>().notNull().default([]),
  updatedAt: updatedAt(),
});

export const preparationPlans = pgTable(
  "preparation_plans",
  {
    id: id(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    goalSummary: text("goal_summary").notNull().default(""),
    durationDays: integer("duration_days").notNull().default(7),
    generatedFrom: jsonb("generated_from").$type<Record<string, unknown>>().notNull().default({}),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    index("ix_preparation_plans_user_id").on(t.userId),
    check("preparation_plans_duration_check", sql`${t.durationDays} between 1 and 60`),
  ]
);

export const preparationTasks = pgTable(
  "preparation_tasks",
  {
    id: id(),
    planId: integer("plan_id")
      .notNull()
      .references(() => preparationPlans.id, { onDelete: "cascade" }),
    dayNumber: integer("day_number").notNull(),
    topic: varchar("topic", { length: 120 }).notNull(),
    objective: text("objective").notNull(),
    recommendedQuestions: jsonb("recommended_questions").$type<string[]>().notNull().default([]),
    status: varchar("status", { length: 30 }).notNull().default("pending"),
    dueDate: varchar("due_date", { length: 30 }).notNull().default(""),
    completedAt: tsNullable("completed_at"),
    notes: text("notes").notNull().default(""),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ix_preparation_tasks_plan_id").on(t.planId),
    check("preparation_tasks_status_check", sql`${t.status} in ('pending','completed','skipped','needs_practice')`),
  ]
);
