import { relations } from "drizzle-orm";
import { appSettings, auditLogs, users } from "./auth.js";
import {
  candidateProfiles,
  jobDescriptions,
  preparationPlans,
  preparationTasks,
  questionBank,
  readinessAssessments,
  readinessProfiles,
  resumeClaims,
  resumeDocuments,
} from "./candidate.js";
import { interviewBookmarks, interviewNotes, interviewSessions, interviewTurns } from "./interviews.js";
import { liveInterviewMessages, liveInterviewSessions } from "./liveInterviews.js";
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
  qaAssignments,
} from "./mlLab.js";
import { candidateNotes, candidateReviews, practiceAttempts, reviewerAssignments } from "./review.js";

export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(candidateProfiles, { fields: [users.id], references: [candidateProfiles.userId] }),
  readinessProfile: one(readinessProfiles, { fields: [users.id], references: [readinessProfiles.userId] }),
  candidateReview: one(candidateReviews, { fields: [users.id], references: [candidateReviews.candidateId] }),
  resumes: many(resumeDocuments),
  jobDescriptions: many(jobDescriptions),
  interviewSessions: many(interviewSessions),
  liveInterviewSessions: many(liveInterviewSessions),
  preparationPlans: many(preparationPlans),
  practiceAttempts: many(practiceAttempts),
  auditLogs: many(auditLogs),
  candidateNotes: many(candidateNotes, { relationName: "candidateNotesTarget" }),
  authoredNotes: many(candidateNotes, { relationName: "candidateNotesAuthor" }),
  reviewerAssignments: many(reviewerAssignments, { relationName: "assignedCandidate" }),
  assignedCandidates: many(reviewerAssignments, { relationName: "assignedReviewer" }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  user: one(users, { fields: [auditLogs.userId], references: [users.id] }),
}));

export const appSettingsRelations = relations(appSettings, ({ one }) => ({
  updatedByUser: one(users, { fields: [appSettings.updatedBy], references: [users.id] }),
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

export const questionBankRelations = relations(questionBank, ({ many }) => ({
  practiceAttempts: many(practiceAttempts),
}));

export const practiceAttemptsRelations = relations(practiceAttempts, ({ one }) => ({
  user: one(users, { fields: [practiceAttempts.userId], references: [users.id] }),
  question: one(questionBank, { fields: [practiceAttempts.questionId], references: [questionBank.id] }),
}));

export const reviewerAssignmentsRelations = relations(reviewerAssignments, ({ one }) => ({
  reviewer: one(users, {
    fields: [reviewerAssignments.reviewerId],
    references: [users.id],
    relationName: "assignedReviewer",
  }),
  candidate: one(users, {
    fields: [reviewerAssignments.candidateId],
    references: [users.id],
    relationName: "assignedCandidate",
  }),
  assignedByUser: one(users, { fields: [reviewerAssignments.assignedBy], references: [users.id] }),
}));

export const candidateReviewsRelations = relations(candidateReviews, ({ one }) => ({
  candidate: one(users, { fields: [candidateReviews.candidateId], references: [users.id] }),
  updatedByUser: one(users, { fields: [candidateReviews.updatedBy], references: [users.id] }),
}));

export const candidateNotesRelations = relations(candidateNotes, ({ one }) => ({
  candidate: one(users, {
    fields: [candidateNotes.candidateId],
    references: [users.id],
    relationName: "candidateNotesTarget",
  }),
  author: one(users, {
    fields: [candidateNotes.authorId],
    references: [users.id],
    relationName: "candidateNotesAuthor",
  }),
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

export const liveInterviewSessionsRelations = relations(liveInterviewSessions, ({ one, many }) => ({
  user: one(users, { fields: [liveInterviewSessions.userId], references: [users.id] }),
  resume: one(resumeDocuments, { fields: [liveInterviewSessions.resumeId], references: [resumeDocuments.id] }),
  messages: many(liveInterviewMessages),
}));

export const liveInterviewMessagesRelations = relations(liveInterviewMessages, ({ one }) => ({
  session: one(liveInterviewSessions, {
    fields: [liveInterviewMessages.sessionId],
    references: [liveInterviewSessions.id],
  }),
}));

export const datasetsRelations = relations(datasets, ({ many }) => ({
  samples: many(datasetSamples),
  qaAssignments: many(qaAssignments),
}));
export const datasetSamplesRelations = relations(datasetSamples, ({ one, many }) => ({
  dataset: one(datasets, { fields: [datasetSamples.datasetId], references: [datasets.id] }),
  annotations: many(annotations),
}));
export const qaAssignmentsRelations = relations(qaAssignments, ({ one }) => ({
  dataset: one(datasets, { fields: [qaAssignments.datasetId], references: [datasets.id] }),
  assignee: one(users, { fields: [qaAssignments.assigneeId], references: [users.id] }),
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
