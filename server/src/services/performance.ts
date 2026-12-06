/**
 * Candidate performance, computed from real records only:
 *   - completed mock interviews (interview_sessions + their answered turns)
 *   - completed AI video interviews (live_interview_sessions.report)
 *   - question-bank practice attempts
 * Nothing is estimated or back-filled. Where there are not enough data points for a trend, the response says so.
 */
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "../db/client.js";
import { interviewSessions, interviewTurns, liveInterviewSessions, practiceAttempts, questionBank } from "../db/schema/index.js";
import { iso, round } from "../lib/http.js";

export interface ScorePoint {
  date: string;
  kind: "mock_interview" | "video_interview" | "practice";
  id: number;
  label: string;
  overall: number | null;
  technical: number | null;
  communication: number | null;
  problem_solving: number | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? round(v) : null);
const mean = (xs: Array<number | null>) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length) : null;
};
/** rubric values are 0-10; scale to 0-100 */
const rubric100 = (r: Record<string, number> | null | undefined, k: string) => (r && typeof r[k] === "number" ? round(r[k] * 10) : null);
/** Problem solving: legacy 8-dimension rubric key, else the judge rubric's closest criterion. */
const problemSolving = (r: Record<string, number> | null | undefined) => rubric100(r, "problem_solving") ?? rubric100(r, "practical_understanding");

export const MIN_POINTS_FOR_TREND = 2;

export async function buildPerformance(userId: number) {
  const mocks = await db()
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.userId, userId))
    .orderBy(asc(interviewSessions.startedAt), asc(interviewSessions.id));
  const mockIds = mocks.map((m) => m.id);
  const turns = mockIds.length
    ? await db()
        .select({
          sessionId: interviewTurns.sessionId,
          topic: interviewTurns.topic,
          overall: interviewTurns.overallScore,
          rubric: interviewTurns.rubricScores,
        })
        .from(interviewTurns)
        .where(and(inArray(interviewTurns.sessionId, mockIds), isNotNull(interviewTurns.overallScore)))
    : [];
  const lives = await db()
    .select()
    .from(liveInterviewSessions)
    .where(eq(liveInterviewSessions.userId, userId))
    .orderBy(asc(liveInterviewSessions.createdAt), asc(liveInterviewSessions.id));
  const attempts = await db()
    .select({ a: practiceAttempts, topic: questionBank.topic, difficulty: questionBank.difficulty })
    .from(practiceAttempts)
    .innerJoin(questionBank, eq(questionBank.id, practiceAttempts.questionId))
    .where(eq(practiceAttempts.userId, userId))
    .orderBy(asc(practiceAttempts.createdAt), asc(practiceAttempts.id));

  const points: ScorePoint[] = [];
  for (const m of mocks) {
    if (m.status !== "completed" || m.overallScore === null) continue;
    const ps = mean(turns.filter((t) => t.sessionId === m.id).map((t) => problemSolving(t.rubric as Record<string, number>)));
    points.push({
      date: iso(m.completedAt ?? m.startedAt)!,
      kind: "mock_interview",
      id: m.id,
      label: m.title,
      overall: num(m.overallScore),
      technical: num(m.technicalScore),
      communication: num(m.communicationScore),
      problem_solving: ps,
    });
  }
  for (const l of lives) {
    const r = (l.report ?? {}) as Record<string, unknown>;
    if (l.status !== "completed" || num(r.overall_score) === null) continue;
    points.push({
      date: iso(l.endedAt ?? l.createdAt)!,
      kind: "video_interview",
      id: l.id,
      label: l.title,
      overall: num(r.overall_score),
      technical: num(r.technical_score),
      communication: num(r.communication_score),
      problem_solving: num(r.problem_solving_score),
    });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));

  const practicePoints: ScorePoint[] = attempts.map(({ a, topic }) => ({
    date: iso(a.createdAt)!,
    kind: "practice",
    id: a.id,
    label: topic,
    overall: a.overallScore,
    technical: a.technicalScore,
    communication: a.communicationScore,
    problem_solving: problemSolving(a.rubricScores),
  }));

  // Topic results: interview turns + practice attempts.
  const topicMap = new Map<string, { n: number; sum: number; source: Set<string> }>();
  const addTopic = (t: string, score: number | null, src: string) => {
    if (score === null || !t) return;
    const cur = topicMap.get(t) ?? { n: 0, sum: 0, source: new Set<string>() };
    cur.n += 1;
    cur.sum += score;
    cur.source.add(src);
    topicMap.set(t, cur);
  };
  for (const t of turns) addTopic(t.topic, num(t.overall), "interview");
  for (const { a, topic } of attempts) addTopic(topic, a.overallScore, "practice");
  const topics = [...topicMap.entries()]
    .map(([topic, v]) => ({ topic, samples: v.n, avg_score: round(v.sum / v.n), sources: [...v.source] }))
    .sort((a, b) => b.avg_score - a.avg_score);

  // Difficulty breakdown for practice.
  const diff = new Map<string, { n: number; sum: number }>();
  for (const { a, difficulty } of attempts) {
    const cur = diff.get(difficulty) ?? { n: 0, sum: 0 };
    cur.n += 1;
    cur.sum += a.overallScore;
    diff.set(difficulty, cur);
  }

  const all = [...points, ...practicePoints];
  const trend = (() => {
    if (points.length < MIN_POINTS_FOR_TREND) {
      return {
        status: "insufficient_history" as const,
        message: `A trend needs at least ${MIN_POINTS_FOR_TREND} completed interviews; there ${points.length === 1 ? "is 1" : `are ${points.length}`}.`,
        delta: null,
      };
    }
    const half = Math.floor(points.length / 2);
    const early = mean(points.slice(0, half).map((p) => p.overall));
    const late = mean(points.slice(points.length - half).map((p) => p.overall));
    const delta = early !== null && late !== null ? round(late - early) : null;
    const status = delta === null ? "insufficient_history" : delta > 2 ? "improving" : delta < -2 ? "declining" : "steady";
    return {
      status,
      message:
        status === "improving"
          ? `Recent interviews average ${delta} points higher than earlier ones.`
          : status === "declining"
            ? `Recent interviews average ${Math.abs(delta!)} points lower than earlier ones.`
            : "Scores are roughly flat across interviews.",
      delta,
    };
  })();

  const latest = points.at(-1) ?? null;
  return {
    totals: {
      mock_interviews: mocks.length,
      mock_interviews_completed: mocks.filter((m) => m.status === "completed").length,
      video_interviews: lives.length,
      video_interviews_completed: lives.filter((l) => l.status === "completed").length,
      interviews_in_progress:
        mocks.filter((m) => m.status !== "completed").length + lives.filter((l) => l.status !== "completed").length,
      practice_attempts: attempts.length,
      questions_practised: new Set(attempts.map((x) => x.a.questionId)).size,
      questions_answered_in_interviews: turns.length,
    },
    averages: {
      overall: mean(points.map((p) => p.overall)),
      technical: mean(points.map((p) => p.technical)),
      communication: mean(points.map((p) => p.communication)),
      problem_solving: mean(points.map((p) => p.problem_solving)),
      practice_overall: mean(practicePoints.map((p) => p.overall)),
    },
    latest,
    trend,
    strongest_topic: topics.length >= 2 ? topics[0] : null,
    weakest_topic: topics.length >= 2 ? topics.at(-1)! : null,
    topics,
    practice_by_difficulty: [...diff.entries()].map(([difficulty, v]) => ({ difficulty, attempts: v.n, avg_score: round(v.sum / v.n) })),
    interview_series: points,
    practice_series: practicePoints,
    last_activity_at: all.length ? all.map((p) => p.date).sort().at(-1)! : null,
  };
}

export type Performance = Awaited<ReturnType<typeof buildPerformance>>;
