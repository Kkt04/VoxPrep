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

export const datasets = pgTable(
  "datasets",
  {
    id: id(),
    ownerId: integer("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description").notNull().default(""),
    /** Bumped on every sample add; experiments freeze the version they ran on. */
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: tsNullable("deleted_at"),
  },
  (t) => [index("ix_datasets_owner_id").on(t.ownerId)]
);

export const datasetSamples = pgTable(
  "dataset_samples",
  {
    id: id(),
    datasetId: integer("dataset_id")
      .notNull()
      .references(() => datasets.id, { onDelete: "cascade" }),
    filename: varchar("filename", { length: 255 }).notNull(),
    path: varchar("path", { length: 500 }).notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    durationS: doublePrecision("duration_s").notNull(),
    sampleRate: integer("sample_rate").notNull(),
    channels: integer("channels").notNull(),
    fileSize: integer("file_size").notNull(),
    language: varchar("language", { length: 16 }).notNull().default(""),
    condition: varchar("condition", { length: 60 }).notNull().default(""),
    /** Human-verified reference transcript only (never model output). */
    referenceText: text("reference_text"),
    createdAt: createdAt(),
  },
  (t) => [unique("uq_sample_hash").on(t.datasetId, t.sha256), index("ix_dataset_samples_dataset_id").on(t.datasetId)]
);

export const models = pgTable("models", {
  id: id(),
  name: varchar("name", { length: 120 }).notNull().unique(),
  provider: varchar("provider", { length: 40 }).notNull(),
  kind: varchar("kind", { length: 10 }).notNull().default("asr"),
  createdAt: createdAt(),
});

export const modelVersions = pgTable(
  "model_versions",
  {
    id: id(),
    modelId: integer("model_id")
      .notNull()
      .references(() => models.id, { onDelete: "cascade" }),
    version: varchar("version", { length: 60 }).notNull(),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    isBaseline: boolean("is_baseline").notNull().default(false),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [unique("uq_model_version").on(t.modelId, t.version), index("ix_model_versions_model_id").on(t.modelId)]
);

export const experiments = pgTable(
  "experiments",
  {
    id: id(),
    ownerId: integer("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    datasetId: integer("dataset_id")
      .notNull()
      .references(() => datasets.id, { onDelete: "restrict" }),
    datasetVersion: integer("dataset_version").notNull(),
    modelAVersionId: integer("model_a_version_id")
      .notNull()
      .references(() => modelVersions.id, { onDelete: "restrict" }),
    modelBVersionId: integer("model_b_version_id").references(() => modelVersions.id, { onDelete: "restrict" }),
    status: varchar("status", { length: 20 }).notNull().default("created"),
    /** Frozen snapshot of sample ids + model configs for reproducibility. */
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ix_experiments_owner_id").on(t.ownerId),
    index("ix_experiments_dataset_id").on(t.datasetId),
    check("experiments_status_check", sql`${t.status} in ('created','running','done','failed')`),
  ]
);

export const experimentResults = pgTable(
  "experiment_results",
  {
    id: id(),
    experimentId: integer("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    sampleId: integer("sample_id")
      .notNull()
      .references(() => datasetSamples.id, { onDelete: "cascade" }),
    modelVersionId: integer("model_version_id")
      .notNull()
      .references(() => modelVersions.id, { onDelete: "cascade" }),
    hypothesis: text("hypothesis").notNull().default(""),
    reference: text("reference"),
    wer: doublePrecision("wer"),
    cer: doublePrecision("cer"),
    latencyMs: doublePrecision("latency_ms"),
    failed: boolean("failed").notNull().default(false),
    error: text("error").notNull().default(""),
  },
  (t) => [
    index("ix_experiment_results_experiment_id").on(t.experimentId),
    index("ix_result_exp_ver").on(t.experimentId, t.modelVersionId),
  ]
);

export const annotations = pgTable(
  "annotations",
  {
    id: id(),
    sampleId: integer("sample_id")
      .notNull()
      .references(() => datasetSamples.id, { onDelete: "cascade" }),
    authorId: integer("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 60 }).notNull(),
    startS: doublePrecision("start_s").notNull(),
    endS: doublePrecision("end_s").notNull(),
    comment: text("comment").notNull().default(""),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    reviewedBy: integer("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ix_annotations_sample_id").on(t.sampleId),
    index("ix_annotations_author_id").on(t.authorId),
    check("annotations_status_check", sql`${t.status} in ('pending','approved','rejected')`),
    check("annotations_range_check", sql`${t.endS} >= ${t.startS}`),
  ]
);

export const regressionReports = pgTable(
  "regression_reports",
  {
    id: id(),
    datasetId: integer("dataset_id")
      .notNull()
      .references(() => datasets.id, { onDelete: "cascade" }),
    baselineVersionId: integer("baseline_version_id")
      .notNull()
      .references(() => modelVersions.id, { onDelete: "cascade" }),
    candidateVersionId: integer("candidate_version_id")
      .notNull()
      .references(() => modelVersions.id, { onDelete: "cascade" }),
    metrics: jsonb("metrics").$type<Record<string, unknown>>().notNull().default({}),
    isRegression: boolean("is_regression").notNull().default(false),
    createdBy: integer("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [index("ix_regression_reports_dataset_id").on(t.datasetId)]
);

/** ReviewerAssignments. */
export const qaAssignments = pgTable(
  "qa_assignments",
  {
    id: id(),
    title: varchar("title", { length: 200 }).notNull(),
    datasetId: integer("dataset_id")
      .notNull()
      .references(() => datasets.id, { onDelete: "cascade" }),
    assigneeId: integer("assignee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assignedBy: integer("assigned_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    status: varchar("status", { length: 30 }).notNull().default("open"),
    priority: varchar("priority", { length: 20 }).notNull().default("medium"),
    dueDate: varchar("due_date", { length: 40 }),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("ix_qa_assignments_dataset_id").on(t.datasetId),
    index("ix_qa_assignments_assignee_id").on(t.assigneeId),
    check("qa_assignments_status_check", sql`${t.status} in ('open','in_review','completed')`),
    check("qa_assignments_priority_check", sql`${t.priority} in ('low','medium','high')`),
  ]
);

export const promptVersions = pgTable(
  "prompt_versions",
  {
    id: id(),
    name: varchar("name", { length: 80 }).notNull(),
    version: varchar("version", { length: 40 }).notNull(),
    systemPrompt: text("system_prompt").notNull(),
    modelIdentifier: varchar("model_identifier", { length: 80 }).notNull().default("configured_groq_or_heuristic"),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("uq_prompt_name_ver").on(t.name, t.version),
    index("ix_prompt_versions_name").on(t.name),
    check("prompt_versions_name_check", sql`${t.name} in ('question_generation','answer_evaluation','report_synthesis')`),
  ]
);

export const interviewerQaTests = pgTable(
  "interviewer_qa_tests",
  {
    id: id(),
    promptVersionId: integer("prompt_version_id").references(() => promptVersions.id, { onDelete: "set null" }),
    testName: varchar("test_name", { length: 160 }).notNull(),
    inputPayload: jsonb("input_payload").$type<Record<string, unknown>>().notNull().default({}),
    generatedOutput: jsonb("generated_output").$type<Record<string, unknown>>().notNull().default({}),
    checks: jsonb("checks").$type<Record<string, boolean>>().notNull().default({}),
    passed: boolean("passed").notNull().default(false),
    latencyMs: doublePrecision("latency_ms").notNull().default(0),
    failureReason: text("failure_reason").notNull().default(""),
    executedBy: integer("executed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("ix_interviewer_qa_tests_prompt_version_id").on(t.promptVersionId)]
);

export const blindEvaluations = pgTable(
  "blind_evaluations",
  {
    id: id(),
    experimentId: integer("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    sampleId: integer("sample_id")
      .notNull()
      .references(() => datasetSamples.id, { onDelete: "cascade" }),
    reviewerId: integer("reviewer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    preferredChoice: varchar("preferred_choice", { length: 20 }).notNull(),
    mapping: jsonb("mapping").$type<Record<string, number>>().notNull().default({}),
    correctnessA: integer("correctness_a").notNull().default(3),
    correctnessB: integer("correctness_b").notNull().default(3),
    intelligibilityA: integer("intelligibility_a").notNull().default(3),
    intelligibilityB: integer("intelligibility_b").notNull().default(3),
    missingWordsNote: text("missing_words_note").notNull().default(""),
    comment: text("comment").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    unique("uq_blind_eval_once").on(t.experimentId, t.reviewerId, t.sampleId),
    index("ix_blind_evaluations_experiment_id").on(t.experimentId),
    check("blind_evaluations_choice_check", sql`${t.preferredChoice} in ('A','B','tie','neither')`),
    check(
      "blind_evaluations_ratings_check",
      sql`${t.correctnessA} between 1 and 5 and ${t.correctnessB} between 1 and 5 and ${t.intelligibilityA} between 1 and 5 and ${t.intelligibilityB} between 1 and 5`
    ),
  ]
);
