/** Blind A/B human evaluation helpers (ported from backend/app/api/routers/ml_lab.py). */
import { asc, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { blindEvaluations, experimentResults, experiments } from "../db/schema/index.js";
import { HttpError } from "../lib/http.js";
import { PyRandom } from "./mlLabRng.js";

type Exp = typeof experiments.$inferSelect;
type Blind = typeof blindEvaluations.$inferSelect;

export interface BlindPair {
  sample_id: number;
  option_a_hypothesis: string;
  option_b_hypothesis: string;
  mapping: { A: number; B: number };
}

export async function getAbExperiment(eid: number): Promise<Exp> {
  const [exp] = eid > 2147483647 ? [] : await db().select().from(experiments).where(eq(experiments.id, eid)).limit(1);
  if (!exp || !exp.modelBVersionId) throw new HttpError(404, "Two-model A/B experiment not found");
  return exp;
}

/**
 * Deterministic per-reviewer A/B shuffling (same RNG stream as Python's random.Random(f"{exp.id}-{reviewer_id}")).
 * The mapping never leaves the server before the reviewer submits; it is recomputed on submission.
 */
export async function blindPairs(exp: Exp, reviewerId: number): Promise<BlindPair[]> {
  const rows = await db()
    .select()
    .from(experimentResults)
    .where(eq(experimentResults.experimentId, exp.id))
    .orderBy(asc(experimentResults.id));
  const bySample = new Map<number, Map<number, (typeof rows)[number]>>();
  for (const r of rows) {
    const m = bySample.get(r.sampleId) ?? new Map();
    m.set(r.modelVersionId, r);
    bySample.set(r.sampleId, m);
  }
  const rng = new PyRandom(`${exp.id}-${reviewerId}`);
  const pairs: BlindPair[] = [];
  for (const sid of [...bySample.keys()].sort((a, b) => a - b)) {
    const modMap = bySample.get(sid)!;
    const ra = modMap.get(exp.modelAVersionId);
    const rb = exp.modelBVersionId ? modMap.get(exp.modelBVersionId) : undefined;
    const flip = rng.random() < 0.5; // consume RNG for every sample so order stays stable
    if (!ra || !rb || ra.error || rb.error) continue;
    const [a, b] = flip ? [rb, ra] : [ra, rb];
    pairs.push({
      sample_id: sid,
      option_a_hypothesis: a.hypothesis,
      option_b_hypothesis: b.hypothesis,
      mapping: { A: a.modelVersionId, B: b.modelVersionId },
    });
  }
  return pairs;
}

/** Aggregate this reviewer's de-anonymized preferences per model version. */
export function preferenceSummary(exp: Exp, evals: Blind[]) {
  const wins = new Map<number, number>([
    [exp.modelAVersionId, 0],
    [exp.modelBVersionId as number, 0],
  ]);
  let ties = 0;
  for (const b of evals) {
    if (b.preferredChoice === "A" || b.preferredChoice === "B") {
      const mv = (b.mapping ?? {})[b.preferredChoice];
      if (mv !== undefined && wins.has(mv)) wins.set(mv, (wins.get(mv) ?? 0) + 1);
    } else ties += 1;
  }
  return {
    wins_by_model_version: Object.fromEntries([...wins.entries()].map(([k, v]) => [String(k), v])),
    ties_or_neither: ties,
    n: evals.length,
  };
}

export const blindDict = (b: Blind) => ({
  id: b.id,
  sample_id: b.sampleId,
  preferred_choice: b.preferredChoice,
  mapping: b.mapping,
  correctness_a: b.correctnessA,
  correctness_b: b.correctnessB,
  intelligibility_a: b.intelligibilityA,
  intelligibility_b: b.intelligibilityB,
  missing_words_note: b.missingWordsNote,
  comment: b.comment,
});
