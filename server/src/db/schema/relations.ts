import { relations } from "drizzle-orm";
import { auditLogs, users } from "./auth.js";
import {
  candidateProfiles,
  jobDescriptions,
  preparationPlans,
  preparationTasks,
  readinessAssessments,
  readinessProfiles,
  resumeClaims,
  resumeDocuments,
} from "./candidate.js";
import { interviewBookmarks, interviewNotes, interviewSessions, interviewTurns } from "./interviews.js";
import {
  annotations,
  blindEvaluations,
  datasetSamples,
  datasets,
  experimentResults,
  experiments,
  interviewerQaTests,
  modelVersions,
  models,
  promptVersions,
} from "./mlLab.js";

export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(candidateProfiles, { fields: [users.id], references: [candidateProfiles.userId] }),
  readinessProfile: one(readinessProfiles, { fields: [users.id], references: [readinessProfiles.userId] }),
  resumes: many(resumeDocuments),
  jobDescriptions: many(jobDescriptions),
  interviewSessions: many(interviewSessions),
  preparationPlans: many(preparationPlans),
  auditLogs: many(auditLogs),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  user: one(users, { fields: [auditLogs.userId], references: [users.id] }),
}));

export const resumeDocumentsRelations = relations(resumeDocuments, ({ one, many }) => ({
  user: one(users, { fields: [resumeDocuments.userId], references: [users.id] }),
  claims: many(resumeClaims),
}));

export const resumeClaimsRelations = relations(resumeClaims, ({ one }) => ({
  resume: one(resumeDocuments, { fields: [resumeClaims.resumeId], references: [resumeDocuments.id] }),
}));

export const readinessAssessmentsRelations = relations(readinessAssessments, ({ one }) => ({
  user: one(users, { fields: [readinessAssessments.userId], references: [users.id] }),
}));

export const readinessProfilesRelations = relations(readinessProfiles, ({ one }) => ({
  assessment: one(readinessAssessments, {
    fields: [readinessProfiles.assessmentId],
    references: [readinessAssessments.id],
  }),
}));

export const preparationPlansRelations = relations(preparationPlans, ({ one, many }) => ({
  user: one(users, { fields: [preparationPlans.userId], references: [users.id] }),
  tasks: many(preparationTasks),
}));

export const preparationTasksRelations = relations(preparationTasks, ({ one }) => ({
  plan: one(preparationPlans, { fields: [preparationTasks.planId], references: [preparationPlans.id] }),
}));

export const interviewSessionsRelations = relations(interviewSessions, ({ one, many }) => ({
  user: one(users, { fields: [interviewSessions.userId], references: [users.id] }),
  resume: one(resumeDocuments, { fields: [interviewSessions.resumeId], references: [resumeDocuments.id] }),
  jobDescription: one(jobDescriptions, {
    fields: [interviewSessions.jobDescriptionId],
    references: [jobDescriptions.id],
  }),
  turns: many(interviewTurns),
  notes: many(interviewNotes),
  bookmarks: many(interviewBookmarks),
}));

export const interviewTurnsRelations = relations(interviewTurns, ({ one, many }) => ({
  session: one(interviewSessions, { fields: [interviewTurns.sessionId], references: [interviewSessions.id] }),
  notes: many(interviewNotes),
}));

export const interviewNotesRelations = relations(interviewNotes, ({ one }) => ({
  turn: one(interviewTurns, { fields: [interviewNotes.turnId], references: [interviewTurns.id] }),
  session: one(interviewSessions, { fields: [interviewNotes.sessionId], references: [interviewSessions.id] }),
}));

export const interviewBookmarksRelations = relations(interviewBookmarks, ({ one }) => ({
  session: one(interviewSessions, { fields: [interviewBookmarks.sessionId], references: [interviewSessions.id] }),
}));

export const datasetsRelations = relations(datasets, ({ many }) => ({ samples: many(datasetSamples) }));
export const datasetSamplesRelations = relations(datasetSamples, ({ one, many }) => ({
  dataset: one(datasets, { fields: [datasetSamples.datasetId], references: [datasets.id] }),
  annotations: many(annotations),
}));
export const modelsRelations = relations(models, ({ many }) => ({ versions: many(modelVersions) }));
export const modelVersionsRelations = relations(modelVersions, ({ one }) => ({
  model: one(models, { fields: [modelVersions.modelId], references: [models.id] }),
}));
export const experimentsRelations = relations(experiments, ({ one, many }) => ({
  dataset: one(datasets, { fields: [experiments.datasetId], references: [datasets.id] }),
  results: many(experimentResults),
  blindEvaluations: many(blindEvaluations),
}));
export const experimentResultsRelations = relations(experimentResults, ({ one }) => ({
  experiment: one(experiments, { fields: [experimentResults.experimentId], references: [experiments.id] }),
}));
export const annotationsRelations = relations(annotations, ({ one }) => ({
  sample: one(datasetSamples, { fields: [annotations.sampleId], references: [datasetSamples.id] }),
  author: one(users, { fields: [annotations.authorId], references: [users.id] }),
}));
export const promptVersionsRelations = relations(promptVersions, ({ many }) => ({ qaTests: many(interviewerQaTests) }));
export const interviewerQaTestsRelations = relations(interviewerQaTests, ({ one }) => ({
  promptVersion: one(promptVersions, {
    fields: [interviewerQaTests.promptVersionId],
    references: [promptVersions.id],
  }),
}));
export const blindEvaluationsRelations = relations(blindEvaluations, ({ one }) => ({
  experiment: one(experiments, { fields: [blindEvaluations.experimentId], references: [experiments.id] }),
}));
