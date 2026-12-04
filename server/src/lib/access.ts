/**
 * Candidate-level access control, enforced on the server for every staff endpoint.
 *
 *  - admin:     every candidate.
 *  - reviewer:  only candidates listed in reviewer_assignments for them.
 *  - candidate: only themselves.
 *
 * A reviewer asking for a candidate they are not assigned to gets 404 (not 403), so the API does not confirm
 * that the candidate exists.
 */
import { and, eq } from "drizzle-orm";
import { db, type Tx } from "../db/client.js";
import { reviewerAssignments, users } from "../db/schema/index.js";
import type { AuthUser } from "./auth.js";
import { HttpError } from "./http.js";

export async function isAssigned(reviewerId: number, candidateId: number, tx?: Tx): Promise<boolean> {
  const [row] = await (tx ?? db())
    .select({ id: reviewerAssignments.id })
    .from(reviewerAssignments)
    .where(and(eq(reviewerAssignments.reviewerId, reviewerId), eq(reviewerAssignments.candidateId, candidateId)))
    .limit(1);
  return !!row;
}

export async function canViewCandidate(user: AuthUser, candidateId: number, tx?: Tx): Promise<boolean> {
  if (user.role === "admin") return true;
  if (user.id === candidateId) return true;
  if (user.role === "reviewer") return isAssigned(user.id, candidateId, tx);
  return false;
}

/** Staff-only view of a candidate (the candidate themself is not "staff" here). Returns the candidate row. */
export async function assertStaffCanViewCandidate(user: AuthUser, candidateId: number, tx?: Tx) {
  if (user.role !== "admin" && user.role !== "reviewer") throw new HttpError(403, "Insufficient permissions");
  const [cand] = await (tx ?? db()).select().from(users).where(eq(users.id, candidateId)).limit(1);
  if (!cand || cand.role !== "candidate") throw new HttpError(404, "Candidate not found");
  if (user.role === "reviewer" && !(await isAssigned(user.id, candidateId, tx))) throw new HttpError(404, "Candidate not found");
  return cand;
}

/** Candidate ids a staff user may see; null means "all" (admin). */
export async function visibleCandidateIds(user: AuthUser, tx?: Tx): Promise<number[] | null> {
  if (user.role === "admin") return null;
  if (user.role !== "reviewer") return [user.id];
  const rows = await (tx ?? db())
    .select({ id: reviewerAssignments.candidateId })
    .from(reviewerAssignments)
    .where(eq(reviewerAssignments.reviewerId, user.id));
  return rows.map((r) => r.id);
}
