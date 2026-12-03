/**
 * Database-backed candidate dashboard & progress aggregation.
 * Port of backend/app/services/workspace/dashboard.py. Never fabricates metrics: values are null when there is
 * no underlying data, and transcription accuracy is only reported against human-verified references.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "../db/client.js";
import {
  annotations,
  auditLogs,
  candidateProfiles,
  datasetSamples,
  datasets,
  experimentResults,
  interviewSessions,
  interviewTurns,
  jobDescriptions,
  preparationPlans,
  preparationTasks,
  questionBank,
  readinessProfiles,
  resumeClaims,
  resumeDocuments,
} from "../db/schema/index.js";
import type { AuthUser } from "../lib/auth.js";
import { iso, round } from "../lib/http.js";

export const ACTION_LABELS: Record<string, string> = {
  interview_completed: "Interview completed",
  interview_started: "Mock interview started",
  resume_uploaded: "Resume uploaded",
  jd_analyzed: "Job description analyzed",
  report_generated: "Evaluation report generated",
  annotation_review: "Reviewer feedback received",
  profile_updated: "Candidate profile updated",
  dataset_create: "Audio dataset created",
  sample_upload: "Audio sample uploaded",
};

/** Python str.capitalize(): first char upper, rest lower. */
const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export async function buildCandidateDashboard(user: AuthUser) {
  const d = db();
  const [profile] = await d.select().from(candidateProfiles).where(eq(candidateProfiles.userId, user.id)).limit(1);
  const resumes = await d
    .select({ id: resumeDocuments.id, filename: resumeDocuments.filename })
    .from(resumeDocuments)
    .where(eq(resumeDocuments.userId, user.id))
    .orderBy(desc(resumeDocuments.createdAt), desc(resumeDocuments.id));
  const jds = await d
    .select({ id: jobDescriptions.id, title: jobDescriptions.title, missingSkills: jobDescriptions.missingSkills })
    .from(jobDescriptions)
    .where(eq(jobDescriptions.userId, user.id))
    .orderBy(desc(jobDescriptions.createdAt), desc(jobDescriptions.id));
  const sessions = await d
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.userId, user.id))
    .orderBy(asc(interviewSessions.startedAt), asc(interviewSessions.id));
  const sessionIds = sessions.map((s) => s.id);
  const turns = sessionIds.length
    ? await d
        .select({
          id: interviewTurns.id,
          sessionId: interviewTurns.sessionId,
          answeredAt: interviewTurns.answeredAt,
          topic: interviewTurns.topic,
          overallScore: interviewTurns.overallScore,
          missingConcepts: interviewTurns.missingConcepts,
          speakingRateWpm: interviewTurns.speakingRateWpm,
          fillerCount: interviewTurns.fillerCount,
          avgPauseS: interviewTurns.avgPauseS,
          audioPath: interviewTurns.audioPath,
          audioQualityStatus: interviewTurns.audioQualityStatus,
          referenceTranscript: interviewTurns.referenceTranscript,
          wer: interviewTurns.wer,
        })
        .from(interviewTurns)
        .where(inArray(interviewTurns.sessionId, sessionIds))
        .orderBy(asc(interviewTurns.id))
    : [];
  type Turn = (typeof turns)[number];

  const completed = sessions.filter((s) => s.status === "completed");
  const answeredTurns = turns.filter((t) => t.answeredAt !== null);

  const totalPracticeS = sessions.reduce((a, s) => a + Number(s.durationS || 0), 0);
  const scoredOverall = completed.filter((s) => s.overallScore !== null).map((s) => Number(s.overallScore));
  const scoredTech = completed.filter((s) => s.technicalScore !== null).map((s) => Number(s.technicalScore));
  const scoredComm = completed.filter((s) => s.communicationScore !== null).map((s) => Number(s.communicationScore));

  const avgOverall = scoredOverall.length ? round(mean(scoredOverall), 1) : null;
  const avgTech = scoredTech.length ? round(mean(scoredTech), 1) : null;
  const avgComm = scoredComm.length ? round(mean(scoredComm), 1) : null;
  const improvementDelta =
    scoredOverall.length >= 2 ? round(scoredOverall[scoredOverall.length - 1] - scoredOverall[scoredOverall.length - 2], 1) : null;

  // Trends
  const turnsBySession = new Map<number, Turn[]>();
  for (const t of turns) {
    const arr = turnsBySession.get(t.sessionId) ?? [];
    arr.push(t);
    turnsBySession.set(t.sessionId, arr);
  }

  const scoreTrend: Array<Record<string, unknown>> = [];
  const speechTrends: Array<Record<string, unknown>> = [];
  const activityCounts = new Map<string, { interviews: number; questions: number }>();
  for (const s of sessions) {
    const key = dayKey(s.completedAt ?? s.startedAt);
    const ac = activityCounts.get(key) ?? { interviews: 0, questions: 0 };
    activityCounts.set(key, ac);
    ac.interviews += 1;
    const sTurns = (turnsBySession.get(s.id) ?? []).filter((t) => t.answeredAt !== null);
    ac.questions += sTurns.length;

    if (s.status === "completed" && s.overallScore !== null) {
      scoreTrend.push({
        session_id: s.id,
        date: key,
        label: s.title.slice(0, 24),
        overall_score: round(Number(s.overallScore), 1),
        technical_score: round(Number(s.technicalScore || 0), 1),
        communication_score: round(Number(s.communicationScore || 0), 1),
      });
    }

    const wpms = sTurns.filter((t) => t.speakingRateWpm !== null).map((t) => Number(t.speakingRateWpm));
    const fillers = sTurns.reduce((a, t) => a + Number(t.fillerCount || 0), 0);
    const pauses = sTurns.filter((t) => t.avgPauseS !== null).map((t) => Number(t.avgPauseS));
    if (wpms.length || sTurns.length) {
      speechTrends.push({
        session_id: s.id,
        date: key,
        label: s.title.slice(0, 24),
        avg_wpm: wpms.length ? round(mean(wpms), 1) : null,
        filler_count: fillers,
        avg_pause_s: pauses.length ? round(mean(pauses), 2) : null,
      });
    }
  }

  const topicScores = new Map<string, number[]>();
  const missingCounter = new Map<string, number>();
  for (const t of answeredTurns) {
    if (t.overallScore !== null) {
      const k = t.topic || "General";
      const arr = topicScores.get(k) ?? [];
      arr.push(Number(t.overallScore));
      topicScores.set(k, arr);
    }
    for (const mc of t.missingConcepts ?? []) missingCounter.set(String(mc), (missingCounter.get(String(mc)) ?? 0) + 1);
  }

  const topicPerformance = [...topicScores]
    .sort((a, b) => mean(b[1]) - mean(a[1]))
    .map(([topic, vals]) => ({ topic, avg_score: round(mean(vals), 1), attempts: vals.length }));

  const activityOverTime = [...activityCounts]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([date, v]) => ({ date, interviews: v.interviews, questions: v.questions }));

  // Recent sessions (newest first)
  const recentSessions = sessions
    .slice(-10)
    .reverse()
    .map((s) => {
      const sTurns = turnsBySession.get(s.id) ?? [];
      return {
        id: s.id,
        title: s.title,
        target_role: s.targetRole,
        difficulty: s.difficulty,
        started_at: iso(s.startedAt),
        completed_at: iso(s.completedAt),
        duration_s: round(Number(s.durationS || 0), 1),
        overall_score: s.overallScore,
        technical_score: s.technicalScore,
        communication_score: s.communicationScore,
        status: s.status,
        has_recording: sTurns.some((t) => !!t.audioPath),
        question_count: sTurns.length,
      };
    });

  // Skill gap analysis derived strictly from real evaluations + latest JD gaps
  const strongestSkills = topicPerformance.filter((t) => t.avg_score >= 75).slice(0, 5);
  let weakestSkills = [...topicPerformance].reverse().filter((t) => t.avg_score < 75).slice(0, 5);
  if (!weakestSkills.length && topicPerformance.length > 1) weakestSkills = [topicPerformance[topicPerformance.length - 1]];

  const latestJd = jds[0] ?? null;
  const jdMissing = latestJd ? latestJd.missingSkills ?? [] : [];

  const weakTopicNames = weakestSkills.map((w) => w.topic);
  const candidateGapTopics = [...weakTopicNames, ...jdMissing.filter((s) => !weakTopicNames.includes(s))];
  const recommendedQuestions: Array<{ id: number; topic: string; difficulty: string; question: string }> = [];
  if (candidateGapTopics.length) {
    const bankItems = await d
      .select({ id: questionBank.id, topic: questionBank.topic, difficulty: questionBank.difficulty, questionText: questionBank.questionText, tags: questionBank.tags })
      .from(questionBank)
      .orderBy(asc(questionBank.id));
    const gapsLower = candidateGapTopics.map((g) => g.toLowerCase());
    for (const q of bankItems) {
      const qTags = new Set([...(q.tags ?? []).map((t) => String(t).toLowerCase()), q.topic.toLowerCase()]);
      if (gapsLower.some((g) => qTags.has(g))) {
        recommendedQuestions.push({ id: q.id, topic: q.topic, difficulty: q.difficulty, question: q.questionText });
      }
      if (recommendedQuestions.length >= 5) break;
    }
  }

  let suggestedNext: Record<string, unknown> | null = null;
  if (weakestSkills.length) {
    const w = weakestSkills[0];
    suggestedNext = {
      target_role: profile?.targetRole ? profile.targetRole : latestJd ? latestJd.title : "Software Engineer",
      focus_topic: w.topic,
      difficulty: "intermediate",
      reason: `Lowest average evaluation score on ${w.topic} (${w.avg_score}/100 across ${w.attempts} turn(s)).`,
    };
  } else if (jdMissing.length) {
    suggestedNext = {
      target_role: latestJd ? latestJd.title : "Software Engineer",
      focus_topic: jdMissing[0],
      difficulty: "intermediate",
      reason: `Skill gap identified in your analyzed job description '${latestJd?.title}'.`,
    };
  }

  // Speech Intelligence Snapshot
  const wpmsAll = answeredTurns.filter((t) => t.speakingRateWpm !== null).map((t) => Number(t.speakingRateWpm));
  const pausesAll = answeredTurns.filter((t) => t.avgPauseS !== null).map((t) => Number(t.avgPauseS));
  const fillersAll = answeredTurns.reduce((a, t) => a + Number(t.fillerCount || 0), 0);
  const qualityTurns = answeredTurns
    .map((t) => t.audioQualityStatus)
    .filter((q) => q && q !== "unknown");
  const latestQuality = qualityTurns.length ? qualityTurns[qualityTurns.length - 1] : "no_audio";

  // Verified transcription accuracy (WER) ONLY when a verified reference exists (turns OR user's dataset experiments)
  let werValues = answeredTurns.filter((t) => t.referenceTranscript && t.wer !== null).map((t) => Number(t.wer));
  if (!werValues.length) {
    const rows = await d
      .select({ wer: experimentResults.wer })
      .from(experimentResults)
      .innerJoin(datasetSamples, eq(experimentResults.sampleId, datasetSamples.id))
      .innerJoin(datasets, eq(datasetSamples.datasetId, datasets.id))
      .where(
        and(
          eq(datasets.ownerId, user.id),
          isNull(datasets.deletedAt),
          isNotNull(datasetSamples.referenceText),
          isNotNull(experimentResults.wer),
          eq(experimentResults.failed, false)
        )
      );
    werValues = rows.map((r) => Number(r.wer));
  }
  const avgWer = werValues.length ? round(mean(werValues), 4) : null;

  // Recent activity from AuditLog + Annotation reviews on user's samples
  const logs = await d
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.userId, user.id))
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(15);
  const recentActivity: Array<{ id: number; action: string; label: string; resource: string; detail: string; at: string }> = [];
  for (const lg of logs) {
    if ((lg.action === "login" || lg.action === "register") && logs.length > 5) continue;
    recentActivity.push({
      id: lg.id,
      action: lg.action,
      label: ACTION_LABELS[lg.action] ?? capitalize(lg.action.replaceAll("_", " ")),
      resource: lg.resource,
      detail: lg.detail,
      at: lg.createdAt.toISOString(),
    });
  }

  // Include reviewer feedback events targeting samples owned by this user (deleted datasets included, as before)
  const reviewedAnns = await d
    .select({ id: annotations.id, label: annotations.label, status: annotations.status, createdAt: annotations.createdAt })
    .from(annotations)
    .innerJoin(datasetSamples, eq(annotations.sampleId, datasetSamples.id))
    .innerJoin(datasets, eq(datasetSamples.datasetId, datasets.id))
    .where(and(eq(datasets.ownerId, user.id), inArray(annotations.status, ["approved", "rejected"])))
    .orderBy(desc(annotations.createdAt), desc(annotations.id))
    .limit(5);
  for (const ann of reviewedAnns) {
    recentActivity.push({
      id: 100000 + ann.id,
      action: "reviewer_feedback",
      label: "Reviewer feedback received",
      resource: `annotation:${ann.id}`,
      detail: `${ann.label} (${ann.status})`,
      at: ann.createdAt.toISOString(),
    });
  }
  recentActivity.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const [readiness] = await d.select().from(readinessProfiles).where(eq(readinessProfiles.userId, user.id)).limit(1);
  const [activePlan] = await d
    .select()
    .from(preparationPlans)
    .where(and(eq(preparationPlans.userId, user.id), eq(preparationPlans.isActive, true)))
    .orderBy(desc(preparationPlans.id))
    .limit(1);
  let planSummary: Record<string, unknown> | null = null;
  if (activePlan) {
    const tasks = await d
      .select()
      .from(preparationTasks)
      .where(eq(preparationTasks.planId, activePlan.id))
      .orderBy(asc(preparationTasks.dayNumber), asc(preparationTasks.id));
    const completedTasks = tasks.filter((t) => t.status === "completed").length;
    const next = tasks.find((t) => t.status === "pending" || t.status === "needs_practice");
    planSummary = {
      id: activePlan.id,
      title: activePlan.title,
      total_tasks: tasks.length,
      completed_tasks: completedTasks,
      progress_pct: tasks.length ? round((completedTasks / tasks.length) * 100, 1) : 0,
      next_task: next
        ? { id: next.id, day_number: next.dayNumber, topic: next.topic, objective: next.objective, due_date: next.dueDate, status: next.status }
        : null,
    };
  }

  const claimsTotal = (await d.select({ id: resumeClaims.id }).from(resumeClaims).where(eq(resumeClaims.userId, user.id))).length;

  return {
    candidate: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      target_role: profile ? profile.targetRole : "",
      headline: profile ? profile.headline : "",
      profile_completed: !!(profile && (profile.targetRole || (profile.skills ?? []).length)),
      readiness_completed: !!readiness,
      has_resume: resumes.length > 0,
      has_jd: jds.length > 0,
      active_resume_name: resumes.length ? resumes[0].filename : null,
      latest_jd_title: latestJd ? latestJd.title : null,
      claims_count: claimsTotal,
    },
    readiness: {
      completed: !!readiness,
      objective_quiz_score: readiness ? readiness.objectiveQuizScore : null,
      recommended_difficulty: readiness ? readiness.recommendedDifficulty : null,
      knowledge_gaps: readiness ? readiness.knowledgeGaps : [],
      suggested_modes: readiness ? readiness.suggestedModes : [],
    },
    preparation_plan: planSummary,
    overview: {
      total_interviews: sessions.length,
      completed_interviews: completed.length,
      total_practice_hours: round(totalPracticeS / 3600, 2),
      avg_overall_score: avgOverall,
      avg_technical_score: avgTech,
      avg_communication_score: avgComm,
      questions_answered: answeredTurns.length,
      improvement_vs_previous: improvementDelta,
    },
    trends: {
      score_trend: scoreTrend,
      topic_performance: topicPerformance,
      activity_over_time: activityOverTime,
      speech_trends: speechTrends,
    },
    recent_sessions: recentSessions,
    skill_gaps: {
      strongest_skills: strongestSkills,
      weakest_skills: weakestSkills,
      frequent_missing_concepts: [...missingCounter]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([concept, count]) => ({ concept, count })),
      jd_missing_skills: jdMissing,
      recommended_topics: candidateGapTopics.slice(0, 6),
      recommended_questions: recommendedQuestions,
      suggested_next_session: suggestedNext,
    },
    speech_snapshot: {
      avg_speaking_rate_wpm: wpmsAll.length ? round(mean(wpmsAll), 1) : null,
      total_filler_words: fillersAll,
      avg_pause_s: pausesAll.length ? round(mean(pausesAll), 2) : null,
      audio_quality_status: latestQuality,
      transcription_accuracy_pct: avgWer !== null ? round(Math.max(0, (1 - avgWer) * 100), 1) : null,
      avg_wer: avgWer,
      has_verified_reference: avgWer !== null,
    },
    recent_activity: recentActivity.slice(0, 10),
  };
}
