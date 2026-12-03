/**
 * Candidate Readiness Assessment & Personalized Preparation Planner.
 * Port of backend/app/services/workspace/assessment.py (pure TypeScript over Drizzle queries).
 */
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import type { Tx } from "../db/client.js";
import {
  interviewSessions,
  interviewTurns,
  jobDescriptions,
  preparationPlans,
  preparationTasks,
  questionBank,
  readinessProfiles,
  resumeDocuments,
} from "../db/schema/index.js";
import { round } from "../lib/http.js";

export interface AssessmentQuestion {
  id: string;
  topic: string;
  difficulty: string;
  question: string;
  options: Array<{ id: string; text: string }>;
  correct_option: string;
}

export const ASSESSMENT_TECH_QUESTIONS: AssessmentQuestion[] = [
  {
    id: "q_db_index",
    topic: "PostgreSQL",
    difficulty: "intermediate",
    question: "When adding a composite B-tree index (col_a, col_b) in PostgreSQL, what is the primary trade-off?",
    options: [
      { id: "a", text: "Faster read lookups on (col_a) and (col_a, col_b), at the cost of extra disk space and slower INSERT/UPDATE/DELETE writes." },
      { id: "b", text: "It speeds up all queries on col_b alone with zero write overhead." },
      { id: "c", text: "It replaces primary keys and disables foreign key checks." },
      { id: "d", text: "It only applies to JSONB columns and slows down SELECT queries." },
    ],
    correct_option: "a",
  },
  {
    id: "q_api_async",
    topic: "FastAPI",
    difficulty: "intermediate",
    question: "In FastAPI, what happens if an `async def` route executes a long CPU-bound or blocking synchronous call directly?",
    options: [
      { id: "a", text: "FastAPI automatically spawns a separate OS process per call." },
      { id: "b", text: "It blocks the asyncio event loop, stalling concurrent requests on that worker." },
      { id: "c", text: "It only affects WebSocket connections, not HTTP routes." },
      { id: "d", text: "It triggers automatic SQLAlchemy rollback." },
    ],
    correct_option: "b",
  },
  {
    id: "q_sys_design",
    topic: "System Design",
    difficulty: "intermediate",
    question: "Why is idempotency important when consuming background audio transcription jobs from a queue?",
    options: [
      { id: "a", text: "Queues deliver at-least-once, so retries or worker crashes can deliver the same job more than once." },
      { id: "b", text: "Idempotency compresses WAV audio files by 50%." },
      { id: "c", text: "It eliminates the need for database transactions." },
      { id: "d", text: "It guarantees zero network latency between regions." },
    ],
    correct_option: "a",
  },
  {
    id: "q_asr_wer",
    topic: "ASR",
    difficulty: "intermediate",
    question: "Why should WER/CER only be calculated against a human-verified reference transcript?",
    options: [
      { id: "a", text: "Because JiWER throws a syntax error on short strings." },
      { id: "b", text: "Using another model or LLM output as ground truth creates circular bias and unreliable error rates." },
      { id: "c", text: "WER only measures audio sample rate." },
      { id: "d", text: "CER is always zero unless reference text is uppercase." },
    ],
    correct_option: "b",
  },
  {
    id: "q_dsa_complex",
    topic: "DSA",
    difficulty: "easy",
    question: "What is the average-case time complexity of looking up a key in a hash map compared to binary search on a sorted array?",
    options: [
      { id: "a", text: "O(n) for hash map vs O(1) for binary search" },
      { id: "b", text: "O(1) average for hash map vs O(log n) for binary search" },
      { id: "c", text: "O(log n) for both structures" },
      { id: "d", text: "O(n log n) for hash map vs O(n) for binary search" },
    ],
    correct_option: "b",
  },
  {
    id: "q_frontend_react",
    topic: "React",
    difficulty: "intermediate",
    question: "In Next.js App Router, why should secret API keys like GROQ_API_KEY never use the NEXT_PUBLIC_ prefix?",
    options: [
      { id: "a", text: "NEXT_PUBLIC_ variables are inlined into client JavaScript bundles and exposed to any browser user." },
      { id: "b", text: "NEXT_PUBLIC_ variables only work in CSS files." },
      { id: "c", text: "They cause TypeScript compilation to fail." },
      { id: "d", text: "They cannot contain alphanumeric characters." },
    ],
    correct_option: "a",
  },
];

export const TARGET_ROLES = [
  "Backend Developer",
  "Frontend Developer",
  "Full Stack Developer",
  "AI/ML Engineer",
  "Speech & Audio Engineer",
  "Data Scientist",
];

export const INTERVIEW_MODES_INFO = [
  { id: "technical", label: "Technical Interview", purpose: "Test core technical knowledge and architecture concepts" },
  { id: "project_deep_dive", label: "Project Deep Dive", purpose: "Evaluate ownership, system decisions, and trade-offs" },
  { id: "dsa", label: "DSA Interview", purpose: "Evaluate problem solving, edge cases, and complexity" },
  { id: "hr", label: "HR / Behavioral", purpose: "STAR behavioral and situational communication" },
  { id: "system_design", label: "System Design", purpose: "Scalability, reliability, storage, and trade-offs" },
  { id: "resume_based", label: "Resume-Based", purpose: "Investigate specific claims and metrics from your resume" },
  { id: "stress", label: "Stress Interview", purpose: "Handle challenging constraints and probing follow-ups" },
  { id: "rapid_fire", label: "Rapid Fire", purpose: "Crisp, concise answers under tight time pressure" },
];

export interface ReadinessEvaluation {
  selfReportedSkills: string[];
  confidenceMap: Record<string, number>;
  objectiveQuizScore: number;
  strongestAreas: string[];
  knowledgeGaps: string[];
  communicationStrengths: string[];
  improvementAreas: string[];
  recommendedDifficulty: string;
  suggestedModes: string[];
  recommendedTopics: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map((s) => String(s)) : []);

/** Compute objective readiness profile while distinguishing self-reported confidence from quiz results. */
export function evaluateReadiness(responses: Record<string, unknown>): ReadinessEvaluation {
  const quizAnswers = isObj(responses.quiz_answers) ? responses.quiz_answers : {};
  const topicCorrect = new Map<string, number>();
  const topicTotal = new Map<string, number>();
  let correctCount = 0;

  for (const q of ASSESSMENT_TECH_QUESTIONS) {
    topicTotal.set(q.topic, (topicTotal.get(q.topic) ?? 0) + 1);
    if (quizAnswers[q.id] === q.correct_option) {
      correctCount += 1;
      topicCorrect.set(q.topic, (topicCorrect.get(q.topic) ?? 0) + 1);
    } else if (!topicCorrect.has(q.topic)) {
      topicCorrect.set(q.topic, 0);
    }
  }

  const totalQ = ASSESSMENT_TECH_QUESTIONS.length;
  const objectiveScore = totalQ ? round((correctCount / totalQ) * 100, 1) : 0;

  const confidenceMap = (isObj(responses.confidence_ratings) ? responses.confidence_ratings : {}) as Record<string, number>;
  const selfSkills = strList(responses.skills);
  const struggles = strList(responses.struggle_areas);

  const strongest = [...topicCorrect].filter(([t, c]) => c === topicTotal.get(t)).map(([t]) => t);
  const gaps = [...topicCorrect].filter(([t, c]) => c < (topicTotal.get(t) ?? 0)).map(([t]) => t);
  for (const st of struggles) if (!gaps.includes(st)) gaps.push(st);

  // Note any overconfidence gap explicitly (high self-rating vs missed quiz item)
  const improvementAreas = gaps.slice(0, 4).map((g) => `Reinforce ${g} fundamentals (missed in objective diagnostic)`);
  for (const [topic, conf] of Object.entries(confidenceMap)) {
    if (typeof conf === "number" && conf >= 4 && gaps.includes(topic)) {
      improvementAreas.unshift(
        `Calibration gap in ${topic}: self-rated confidence ${conf}/5, but objective diagnostic question was missed.`
      );
    }
  }

  const exp = String(responses.experience_level || "intermediate");
  let recDiff: string;
  if (objectiveScore >= 80 && (exp === "senior" || exp === "staff")) recDiff = "hard";
  else if (objectiveScore >= 55) recDiff = "intermediate";
  else recDiff = "easy";

  const suggestedModes = ["technical", "resume_based"];
  if (gaps.includes("System Design") || exp === "senior" || exp === "staff") suggestedModes.push("system_design");
  if (gaps.includes("DSA")) suggestedModes.push("dsa");
  suggestedModes.push("hr");

  const commStrengths: string[] = [];
  if (responses.goals) commStrengths.push(`Clear preparation objective: ${Array.from(String(responses.goals)).slice(0, 100).join("")}`);
  if (responses.preferred_interview_language) {
    commStrengths.push(`Preferred language set to ${String(responses.preferred_interview_language)}`);
  }

  return {
    selfReportedSkills: selfSkills,
    confidenceMap,
    objectiveQuizScore: objectiveScore,
    strongestAreas: strongest,
    knowledgeGaps: gaps,
    communicationStrengths: commStrengths.length ? commStrengths : ["Completed baseline readiness diagnostic"],
    improvementAreas: improvementAreas.length
      ? improvementAreas
      : ["Practice timed mock interviews across technical and behavioral modes"],
    recommendedDifficulty: recDiff,
    suggestedModes: suggestedModes.slice(0, 4),
    recommendedTopics: [...gaps, ...selfSkills.filter((s) => !gaps.includes(s))].slice(0, 6),
  };
}

const FALLBACK_TOPICS = ["System Design", "FastAPI", "PostgreSQL", "DSA", "Project Deep Dive", "Communication", "Full Mock"];

function addDaysIso(d: Date, days: number): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days));
  return x.toISOString().slice(0, 10);
}

/**
 * Build a multi-day actionable preparation plan from real DB context. Must run inside a transaction:
 * deactivates older active plans, inserts the plan and its tasks. Returns the new plan id.
 */
export async function buildPreparationPlan(tx: Tx, userId: number, durationDays = 7): Promise<number> {
  const [readiness] = await tx.select().from(readinessProfiles).where(eq(readinessProfiles.userId, userId)).limit(1);
  const [latestJd] = await tx
    .select()
    .from(jobDescriptions)
    .where(eq(jobDescriptions.userId, userId))
    .orderBy(desc(jobDescriptions.createdAt), desc(jobDescriptions.id))
    .limit(1);
  const [latestResume] = await tx
    .select()
    .from(resumeDocuments)
    .where(eq(resumeDocuments.userId, userId))
    .orderBy(desc(resumeDocuments.isActive), desc(resumeDocuments.createdAt), desc(resumeDocuments.id))
    .limit(1);
  const turns = await tx
    .select({ topic: interviewTurns.topic, overallScore: interviewTurns.overallScore, fillerCount: interviewTurns.fillerCount })
    .from(interviewTurns)
    .innerJoin(interviewSessions, eq(interviewTurns.sessionId, interviewSessions.id))
    .where(and(eq(interviewSessions.userId, userId), isNotNull(interviewTurns.answeredAt)))
    .orderBy(asc(interviewTurns.id));

  const topicScores = new Map<string, number[]>();
  let fillersTotal = 0;
  for (const t of turns) {
    if (t.overallScore !== null) {
      const arr = topicScores.get(t.topic) ?? [];
      arr.push(Number(t.overallScore));
      topicScores.set(t.topic, arr);
    }
    fillersTotal += Number(t.fillerCount || 0);
  }
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const weakTopics = [...topicScores]
    .sort((a, b) => avg(a[1]) - avg(b[1]))
    .filter(([, scores]) => avg(scores) < 78)
    .map(([topic]) => topic);

  const jdMissing = latestJd?.missingSkills ?? [];
  const priorityTopics: string[] = [];
  for (const src of [
    weakTopics,
    jdMissing,
    readiness?.knowledgeGaps ?? [],
    readiness?.recommendedTopics ?? [],
    latestResume?.parsedSkills ?? [],
    FALLBACK_TOPICS,
  ]) {
    for (const item of src ?? []) if (item && !priorityTopics.includes(item)) priorityTopics.push(item);
  }

  const bank = await tx
    .select({ topic: questionBank.topic, tags: questionBank.tags, questionText: questionBank.questionText })
    .from(questionBank)
    .orderBy(asc(questionBank.id));

  // Deactivate older active plans
  await tx
    .update(preparationPlans)
    .set({ isActive: false })
    .where(and(eq(preparationPlans.userId, userId), eq(preparationPlans.isActive, true)));

  const targetRole = latestJd?.title || "Target Software/ML Role";
  const [plan] = await tx
    .insert(preparationPlans)
    .values({
      userId,
      title: `${durationDays}-Day Prep Plan — ${targetRole}`,
      goalSummary:
        `Targeted plan derived from ` +
        `${readiness ? "your readiness diagnostic, " : ""}` +
        `${latestJd ? "JD skill gaps, " : ""}` +
        `${turns.length ? `${turns.length} evaluated interview turns` : "your profile setup"}.`,
      durationDays,
      generatedFrom: {
        has_readiness: !!readiness,
        jd_id: latestJd?.id ?? null,
        resume_id: latestResume?.id ?? null,
        evaluated_turns: turns.length,
      },
      isActive: true,
    })
    .returning({ id: preparationPlans.id });

  const today = new Date();
  const rows: Array<typeof preparationTasks.$inferInsert> = [];
  for (let day = 1; day <= durationDays; day++) {
    let topic: string;
    let objective: string;
    if (day === durationDays) {
      topic = "Full Multi-Mode Mock";
      objective =
        "Run a combined Technical + Project Deep Dive + HR interview under realistic timing and review your report.";
    } else if (day === durationDays - 1 && durationDays >= 4) {
      topic = "Communication & Delivery";
      objective =
        fillersTotal > 0
          ? `Practice concise STAR framing and reduce filler words (${fillersTotal} detected across past turns) using Replay Studio.`
          : "Record 3 spoken answers focusing on steady 120–155 WPM pacing and structured transitions.";
    } else {
      topic = priorityTopics[(day - 1) % priorityTopics.length];
      const sourceReason = weakTopics.includes(topic)
        ? "weak interview score"
        : latestJd && jdMissing.includes(topic)
          ? "JD skill gap"
          : "readiness & core focus";
      objective = `Master core concepts, trade-offs, and failure modes in ${topic} (${sourceReason}).`;
    }

    const tl = topic.toLowerCase();
    let matching = bank
      .filter((q) => q.topic.toLowerCase().includes(tl) || (q.tags ?? []).some((tag) => String(tag).toLowerCase().includes(tl)))
      .slice(0, 3)
      .map((q) => q.questionText);
    if (!matching.length) matching = bank.slice(0, 2).map((q) => q.questionText);

    rows.push({
      planId: plan.id,
      dayNumber: day,
      topic: topic.slice(0, 120),
      objective,
      recommendedQuestions: matching,
      status: "pending",
      dueDate: addDaysIso(today, day - 1),
    });
  }
  if (rows.length) await tx.insert(preparationTasks).values(rows);
  return plan.id;
}
