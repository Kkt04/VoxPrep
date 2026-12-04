/**
 * Staff workspace API (admins + reviewers), mounted at /api/staff.
 *
 * Scope rules (server-enforced; see lib/access.ts):
 *  - admin: all candidates, global metrics, reviewer assignments, CV download.
 *  - reviewer: only candidates assigned to them; everything below is filtered to that set. CV preview inline only.
 *  - candidate: 403 on every route here.
 */
import { extname } from "node:path";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, lte, or, type SQL } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import {
  auditLogs,
  candidateNotes,
  candidateProfiles,
  candidateReviews,
  interviewSessions,
  interviewTurns,
  liveInterviewSessions,
  practiceAttempts,
  questionBank,
  resumeClaims,
  resumeDocuments,
  REVIEW_STATUSES,
  reviewerAssignments,
  users,
} from "../db/schema/index.js";
import { assertStaffCanViewCandidate, visibleCandidateIds } from "../lib/access.js";
import { audit } from "../lib/audit.js";
import { me, requireAuth, requireRoles, type AuthUser } from "../lib/auth.js";
import { ah, HttpError, intParam, isUniqueViolation, iso, parse, round } from "../lib/http.js";
import { hasStoredFile, readStoredBytes, sendStoredFile } from "../lib/storage.js";
import { ai } from "../services/aiClient.js";
import { ACTION_LABELS } from "../services/dashboard.js";
import { liveMessages, messagePublic, sessionPublic } from "../services/liveInterview.js";
import { buildPerformance } from "../services/performance.js";
import { config } from "../config.js";

type UserRow = typeof users.$inferSelect;
type ProfileRow = typeof candidateProfiles.$inferSelect;

/** Profile completion: share of the fields a recruiter actually needs that the candidate has filled in. */
function completion(p: ProfileRow | undefined, hasCv: boolean) {
  const checks = [
    !!p?.headline,
    !!p?.targetRole,
    (p?.skills?.length ?? 0) > 0,
    !!p?.bio,
    !!p?.education,
    !!p?.location,
    (p?.yearsExperience ?? 0) > 0 || p?.experienceLevel === "beginner",
    hasCv,
  ];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

const DirectoryQuery = z.object({
  q: z.string().optional(),
  skill: z.string().optional(),
  role: z.string().optional(),
  performance: z.enum(["high", "medium", "low", "none"]).optional(),
  review_status: z.enum(REVIEW_STATUSES).optional(),
  sort: z.enum(["name", "last_active", "latest_score", "interviews"]).default("last_active"),
});

/** Scope filter: null = everything (admin). */
async function scopedIds(user: AuthUser): Promise<number[] | null> {
  return visibleCandidateIds(user);
}
const inScope = (ids: number[] | null, col: Parameters<typeof inArray>[0]): SQL | undefined =>
  ids === null ? undefined : ids.length ? inArray(col, ids) : eq(col, -1);

interface DirectoryRow {
  id: number;
  name: string;
  email: string;
  is_active: boolean;
  joined_at: string | null;
  target_role: string;
  headline: string;
  skills: string[];
  profile_completion: number;
  cv: { id: number; filename: string; uploaded_at: string | null } | null;
  interviews: number;
  completed_interviews: number;
  practice_attempts: number;
  latest_score: number | null;
  avg_score: number | null;
  last_active_at: string | null;
  review_status: string;
  reviewers: Array<{ id: number; name: string }>;
}

async function directory(user: AuthUser): Promise<DirectoryRow[]> {
  const ids = await scopedIds(user);
  const cands = await db()
    .select()
    .from(users)
    .where(and(eq(users.role, "candidate"), inScope(ids, users.id)))
    .orderBy(asc(users.name));
  if (!cands.length) return [];
  const cids = cands.map((c) => c.id);
  const [profiles, cvs, mocks, lives, attempts, reviews, assigns, lastAudit] = await Promise.all([
    db().select().from(candidateProfiles).where(inArray(candidateProfiles.userId, cids)),
    db()
      .select({ id: resumeDocuments.id, userId: resumeDocuments.userId, filename: resumeDocuments.filename, createdAt: resumeDocuments.createdAt, skills: resumeDocuments.parsedSkills })
      .from(resumeDocuments)
      .where(and(inArray(resumeDocuments.userId, cids), eq(resumeDocuments.isActive, true)))
      .orderBy(desc(resumeDocuments.createdAt)),
    db()
      .select({ userId: interviewSessions.userId, status: interviewSessions.status, score: interviewSessions.overallScore, at: interviewSessions.startedAt, done: interviewSessions.completedAt })
      .from(interviewSessions)
      .where(inArray(interviewSessions.userId, cids)),
    db()
      .select({ userId: liveInterviewSessions.userId, status: liveInterviewSessions.status, score: liveInterviewSessions.overallScore, at: liveInterviewSessions.createdAt, done: liveInterviewSessions.endedAt })
      .from(liveInterviewSessions)
      .where(inArray(liveInterviewSessions.userId, cids)),
    db()
      .select({ userId: practiceAttempts.userId, at: practiceAttempts.createdAt })
      .from(practiceAttempts)
      .where(inArray(practiceAttempts.userId, cids)),
    db().select().from(candidateReviews).where(inArray(candidateReviews.candidateId, cids)),
    db()
      .select({ candidateId: reviewerAssignments.candidateId, id: users.id, name: users.name })
      .from(reviewerAssignments)
      .innerJoin(users, eq(users.id, reviewerAssignments.reviewerId))
      .where(inArray(reviewerAssignments.candidateId, cids)),
    db().select({ userId: auditLogs.userId, at: auditLogs.createdAt }).from(auditLogs).where(inArray(auditLogs.userId, cids)),
  ]);
  const by = <T extends { userId: number | null }>(xs: T[]) => {
    const m = new Map<number, T[]>();
    for (const x of xs) if (x.userId !== null) m.set(x.userId, [...(m.get(x.userId) ?? []), x]);
    return m;
  };
  const prof = new Map(profiles.map((p) => [p.userId, p]));
  const cvBy = by(cvs);
  const sess = by([...mocks, ...lives]);
  const att = by(attempts);
  const aud = by(lastAudit);
  const rev = new Map(reviews.map((r) => [r.candidateId, r.status]));
  const asg = new Map<number, Array<{ id: number; name: string }>>();
  for (const a of assigns) asg.set(a.candidateId, [...(asg.get(a.candidateId) ?? []), { id: a.id, name: a.name }]);

  return cands.map((c) => {
    const p = prof.get(c.id);
    const cv = cvBy.get(c.id)?.[0];
    const ss = sess.get(c.id) ?? [];
    const done = ss.filter((s) => s.status === "completed" && s.score !== null).sort((a, b) => +(a.done ?? a.at) - +(b.done ?? b.at));
    const stamps = [c.createdAt, ...ss.map((s) => s.done ?? s.at), ...(att.get(c.id) ?? []).map((a) => a.at), ...(aud.get(c.id) ?? []).map((a) => a.at)];
    return {
      id: c.id,
      name: c.name,
      email: c.email,
      is_active: c.isActive,
      joined_at: iso(c.createdAt),
      target_role: p?.targetRole ?? "",
      headline: p?.headline ?? "",
      skills: [...new Set([...(p?.skills ?? []), ...(cv?.skills ?? [])])].slice(0, 30),
      profile_completion: completion(p, !!cv),
      cv: cv ? { id: cv.id, filename: cv.filename, uploaded_at: iso(cv.createdAt) } : null,
      interviews: ss.length,
      completed_interviews: done.length,
      practice_attempts: att.get(c.id)?.length ?? 0,
      latest_score: done.length ? round(done.at(-1)!.score!) : null,
      avg_score: done.length ? round(done.reduce((s, x) => s + x.score!, 0) / done.length) : null,
      last_active_at: iso(new Date(Math.max(...stamps.map((d) => +d)))),
      review_status: rev.get(c.id) ?? "not_reviewed",
      reviewers: asg.get(c.id) ?? [],
    };
  });
}

const band = (s: number | null) => (s === null ? "none" : s >= 75 ? "high" : s >= 55 ? "medium" : "low");

export function staffRouter(): Router {
  const r = Router();
  r.use(requireAuth, requireRoles("reviewer", "admin"));
  const adminOnly = requireRoles("admin");

  // ---------- overview ----------
  r.get(
    "/overview",
    ah(async (req, res) => {
      const user = me(req);
      const rows = await directory(user);
      const ids = await scopedIds(user);
      const mocks = await db()
        .select({ id: interviewSessions.id, userId: interviewSessions.userId, status: interviewSessions.status, score: interviewSessions.overallScore, title: interviewSessions.title, at: interviewSessions.startedAt, done: interviewSessions.completedAt })
        .from(interviewSessions)
        .where(inScope(ids, interviewSessions.userId));
      const lives = await db()
        .select({ id: liveInterviewSessions.id, userId: liveInterviewSessions.userId, status: liveInterviewSessions.status, score: liveInterviewSessions.overallScore, title: liveInterviewSessions.title, at: liveInterviewSessions.createdAt, done: liveInterviewSessions.endedAt })
        .from(liveInterviewSessions)
        .where(inScope(ids, liveInterviewSessions.userId));
      const candIds = new Set(rows.map((r) => r.id));
      const all = [
        ...mocks.filter((m) => candIds.has(m.userId)).map((m) => ({ ...m, kind: "mock_interview" as const })),
        ...lives.filter((m) => candIds.has(m.userId)).map((m) => ({ ...m, kind: "video_interview" as const })),
      ];
      const completed = all.filter((s) => s.status === "completed");
      const scored = completed.filter((s) => s.score !== null);
      const names = new Map(rows.map((r) => [r.id, r.name]));
      const recent = [...all]
        .sort((a, b) => +(b.done ?? b.at) - +(a.done ?? a.at))
        .slice(0, 8)
        .map((s) => ({
          kind: s.kind,
          id: s.id,
          candidate_id: s.userId,
          candidate_name: names.get(s.userId) ?? `User #${s.userId}`,
          title: s.title,
          status: s.status,
          score: s.score === null ? null : round(s.score),
          at: iso(s.done ?? s.at),
        }));
      const needsReview = rows
        .filter((r) => r.completed_interviews > 0 && (r.review_status === "not_reviewed" || r.review_status === "in_review"))
        .sort((a, b) => (b.last_active_at ?? "").localeCompare(a.last_active_at ?? ""))
        .slice(0, 8)
        .map((r) => ({ id: r.id, name: r.name, target_role: r.target_role, latest_score: r.latest_score, review_status: r.review_status, completed_interviews: r.completed_interviews }));
      let system: unknown[] = [];
      if (user.role === "admin") {
        const logs = await db()
          .select({ l: auditLogs, name: users.name })
          .from(auditLogs)
          .leftJoin(users, eq(users.id, auditLogs.userId))
          .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
          .limit(10);
        system = logs.map(({ l, name }) => ({ id: l.id, action: l.action, label: ACTION_LABELS[l.action] ?? l.action.replace(/_/g, " "), user_name: name, resource: l.resource, at: iso(l.createdAt) }));
      }
      res.json({
        scope: user.role === "admin" ? "all" : "assigned",
        candidates: rows.length,
        interviews: {
          total: all.length,
          completed: completed.length,
          in_progress: all.length - completed.length,
          mock: all.filter((s) => s.kind === "mock_interview").length,
          video: all.filter((s) => s.kind === "video_interview").length,
        },
        avg_score: scored.length ? round(scored.reduce((s, x) => s + x.score!, 0) / scored.length) : null,
        review_status_counts: Object.fromEntries(REVIEW_STATUSES.map((s) => [s, rows.filter((r) => r.review_status === s).length])),
        needs_review: needsReview,
        recent_interviews: recent,
        system_activity: system,
      });
    })
  );

  // ---------- candidate directory ----------
  r.get(
    "/candidates",
    ah(async (req, res) => {
      const user = me(req);
      const q = parse(DirectoryQuery, req.query);
      let rows = await directory(user);
      const needle = q.q?.trim().toLowerCase();
      if (needle) rows = rows.filter((r) => r.name.toLowerCase().includes(needle) || r.email.toLowerCase().includes(needle));
      if (q.skill) {
        const s = q.skill.toLowerCase();
        rows = rows.filter((r) => r.skills.some((k) => k.toLowerCase().includes(s)));
      }
      if (q.role) {
        const s = q.role.toLowerCase();
        rows = rows.filter((r) => r.target_role.toLowerCase().includes(s));
      }
      if (q.performance) rows = rows.filter((r) => band(r.latest_score) === q.performance);
      if (q.review_status) rows = rows.filter((r) => r.review_status === q.review_status);
      const cmp: Record<string, (a: DirectoryRow, b: DirectoryRow) => number> = {
        name: (a, b) => a.name.localeCompare(b.name),
        last_active: (a, b) => (b.last_active_at ?? "").localeCompare(a.last_active_at ?? ""),
        latest_score: (a, b) => (b.latest_score ?? -1) - (a.latest_score ?? -1),
        interviews: (a, b) => b.interviews - a.interviews,
      };
      rows.sort(cmp[q.sort]);
      const all = await directory(user);
      res.json({
        items: rows,
        total: rows.length,
        facets: {
          skills: [...new Set(all.flatMap((r) => r.skills))].sort((a, b) => a.localeCompare(b)).slice(0, 80),
          roles: [...new Set(all.map((r) => r.target_role).filter(Boolean))].sort(),
        },
        scope: user.role === "admin" ? "all" : "assigned",
      });
    })
  );

  // ---------- candidate profile ----------
  r.get(
    "/candidates/:cid",
    ah(async (req, res) => {
      const user = me(req);
      const cand = await assertStaffCanViewCandidate(user, intParam(req.params.cid, "candidate_id"));
      const [profile] = await db().select().from(candidateProfiles).where(eq(candidateProfiles.userId, cand.id)).limit(1);
      const resumes = await db().select().from(resumeDocuments).where(eq(resumeDocuments.userId, cand.id)).orderBy(desc(resumeDocuments.createdAt));
      const active = resumes.find((d) => d.isActive) ?? null;
      const claims = active ? await db().select().from(resumeClaims).where(eq(resumeClaims.resumeId, active.id)) : [];
      const [review] = await db()
        .select({ r: candidateReviews, by: users.name })
        .from(candidateReviews)
        .leftJoin(users, eq(users.id, candidateReviews.updatedBy))
        .where(eq(candidateReviews.candidateId, cand.id))
        .limit(1);
      const reviewers = await db()
        .select({ assignment_id: reviewerAssignments.id, id: users.id, name: users.name, email: users.email, assigned_at: reviewerAssignments.createdAt })
        .from(reviewerAssignments)
        .innerJoin(users, eq(users.id, reviewerAssignments.reviewerId))
        .where(eq(reviewerAssignments.candidateId, cand.id));
      const perf = await buildPerformance(cand.id);
      const selfSkills = profile?.skills ?? [];
      const cvSkills = active?.parsedSkills ?? [];
      // System suggestions, kept separate from anything the candidate or their CV states.
      const evidenced = new Set(perf.topics.map((t) => t.topic.toLowerCase()));
      const unpractised = cvSkills.filter((s) => !evidenced.has(s.toLowerCase())).slice(0, 8);
      const weak = perf.topics.filter((t) => t.avg_score < 60).map((t) => t.topic).slice(0, 5);
      await audit(user.id, "candidate_profile_viewed", `candidate:${cand.id}`, "", undefined, {
        role: user.role,
        metadata: { viewer_role: user.role },
      });

      res.json({
        candidate: { id: cand.id, name: cand.name, email: cand.email, is_active: cand.isActive, joined_at: iso(cand.createdAt) },
        profile: {
          headline: profile?.headline ?? "",
          target_role: profile?.targetRole ?? "",
          experience_level: profile?.experienceLevel ?? "",
          years_experience: profile?.yearsExperience ?? 0,
          education: profile?.education ?? "",
          location: profile?.location ?? "",
          bio: profile?.bio ?? "",
          goals: profile?.goals ?? "",
          skills: selfSkills,
          preferred_topics: profile?.preferredTopics ?? [],
          target_companies: profile?.targetCompanies ?? [],
          github_url: profile?.githubUrl ?? "",
          linkedin_url: profile?.linkedinUrl ?? "",
          completion: completion(profile, !!active),
        },
        cv: active
          ? {
              id: active.id,
              filename: active.filename,
              mime_type: active.mimeType,
              file_size: active.fileSize,
              uploaded_at: iso(active.createdAt),
              previewable: [".pdf", ".txt", ".md"].includes(extname(active.filename).toLowerCase()),
              can_download: user.role === "admin",
              summary: active.summary,
              extracted: {
                skills: active.parsedSkills,
                projects: active.parsedProjects,
                experience: active.parsedExperience,
                education: active.parsedEducation,
                achievements: active.parsedAchievements,
              },
              claims: claims.map((c) => ({ id: c.id, ...pickClaim(c) })),
            }
          : null,
        cv_history: resumes.map((d) => ({ id: d.id, filename: d.filename, uploaded_at: iso(d.createdAt), is_active: d.isActive })),
        insights: {
          note: "Suggestions are generated by VoxPrep from interview and practice results. They are not claims about the candidate's qualifications.",
          cv_skills_without_interview_evidence: unpractised,
          weak_topics: weak,
          self_reported_not_in_cv: selfSkills.filter((s) => !cvSkills.some((k) => k.toLowerCase() === s.toLowerCase())).slice(0, 10),
        },
        review: {
          status: review?.r.status ?? "not_reviewed",
          updated_at: iso(review?.r.updatedAt),
          updated_by: review?.by ?? null,
        },
        reviewers: reviewers.map((r) => ({ ...r, assigned_at: iso(r.assigned_at) })),
        performance: perf,
        permissions: { can_assign: user.role === "admin", can_download_cv: user.role === "admin" },
      });
    })
  );

  // ---------- CV preview (inline) / download (admin) ----------
  r.get(
    "/candidates/:cid/resumes/:rid/file",
    ah(async (req, res, next) => {
      const user = me(req);
      const cand = await assertStaffCanViewCandidate(user, intParam(req.params.cid, "candidate_id"));
      const rid = intParam(req.params.rid, "resume_id");
      const [doc] = await db().select().from(resumeDocuments).where(and(eq(resumeDocuments.id, rid), eq(resumeDocuments.userId, cand.id))).limit(1);
      if (!doc) throw new HttpError(404, "Resume not found");
      if (!hasStoredFile(doc.storagePath)) throw new HttpError(404, "Resume file missing on disk");
      const download = req.query.download === "1";
      if (download && user.role !== "admin") throw new HttpError(403, "Only admins can download CV files; use the inline preview");
      const ext = extname(doc.filename).toLowerCase();
      const type = ext === ".pdf" ? "application/pdf" : ext === ".md" || ext === ".txt" ? "text/plain; charset=utf-8" : "application/octet-stream";
      if (!download && type === "application/octet-stream") throw new HttpError(415, "This file type cannot be previewed");
      await audit(user.id, download ? "cv_downloaded" : "cv_viewed", `resume:${doc.id}`, `candidate:${cand.id}`);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      // Sandbox: the preview must not run scripts or be framed by other origins.
      res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      const safe = doc.filename.replace(/[^\w.\- ]+/g, "_");
      res.setHeader("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${safe}"`);
      res.type(type);
      if (type.startsWith("text/")) {
        const file = await readStoredBytes(doc.storagePath);
        if (!file) throw new HttpError(404, "Resume file missing on disk");
        return res.send(file.buf.toString("utf8"));
      }
      await sendStoredFile(res, next, doc.storagePath, { contentType: type, notFoundMessage: "Resume file missing on disk" });
    })
  );

  // ---------- performance, interviews, activity ----------
  r.get(
    "/candidates/:cid/performance",
    ah(async (req, res) => {
      const cand = await assertStaffCanViewCandidate(me(req), intParam(req.params.cid, "candidate_id"));
      res.json(await buildPerformance(cand.id));
    })
  );

  r.get(
    "/candidates/:cid/interviews",
    ah(async (req, res) => {
      const cand = await assertStaffCanViewCandidate(me(req), intParam(req.params.cid, "candidate_id"));
      res.json({ items: await interviewList([cand.id], new Map([[cand.id, cand.name]])) });
    })
  );

  r.get(
    "/candidates/:cid/practice",
    ah(async (req, res) => {
      const cand = await assertStaffCanViewCandidate(me(req), intParam(req.params.cid, "candidate_id"));
      const rows = await db()
        .select({ a: practiceAttempts, topic: questionBank.topic, text: questionBank.questionText, difficulty: questionBank.difficulty })
        .from(practiceAttempts)
        .innerJoin(questionBank, eq(questionBank.id, practiceAttempts.questionId))
        .where(eq(practiceAttempts.userId, cand.id))
        .orderBy(desc(practiceAttempts.createdAt))
        .limit(200);
      res.json({
        items: rows.map(({ a, topic, text, difficulty }) => ({
          id: a.id,
          question_id: a.questionId,
          question_text: text,
          topic,
          difficulty,
          answer_text: a.answerText,
          overall_score: a.overallScore,
          correct_concepts: a.correctConcepts,
          missing_concepts: a.missingConcepts,
          feedback: a.feedback,
          evaluation_mode: a.evaluationMode,
          created_at: iso(a.createdAt),
        })),
      });
    })
  );

  r.get(
    "/candidates/:cid/activity",
    ah(async (req, res) => {
      const cand = await assertStaffCanViewCandidate(me(req), intParam(req.params.cid, "candidate_id"));
      const logs = await db()
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.userId, cand.id))
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(100);
      res.json({
        items: logs.map((l) => ({ id: l.id, action: l.action, label: ACTION_LABELS[l.action] ?? l.action.replace(/_/g, " "), resource: l.resource, at: iso(l.createdAt) })),
      });
    })
  );

  // ---------- notes + review status ----------
  const NoteIn = z.object({
    kind: z.enum(["note", "evaluation"]).default("note"),
    body: z.string().trim().min(2).max(5000),
    ratings: z.record(z.string().max(40), z.number().min(1).max(5)).default({}),
  });
  r.get(
    "/candidates/:cid/notes",
    ah(async (req, res) => {
      const cand = await assertStaffCanViewCandidate(me(req), intParam(req.params.cid, "candidate_id"));
      const rows = await db()
        .select({ n: candidateNotes, author: users.name, authorRole: users.role })
        .from(candidateNotes)
        .leftJoin(users, eq(users.id, candidateNotes.authorId))
        .where(eq(candidateNotes.candidateId, cand.id))
        .orderBy(desc(candidateNotes.createdAt), desc(candidateNotes.id));
      res.json({ items: rows.map(({ n, author, authorRole }) => noteDict(n, author, authorRole, me(req))) });
    })
  );
  r.post(
    "/candidates/:cid/notes",
    ah(async (req, res) => {
      const user = me(req);
      const cand = await assertStaffCanViewCandidate(user, intParam(req.params.cid, "candidate_id"));
      const body = parse(NoteIn, req.body ?? {});
      const [n] = await db().insert(candidateNotes).values({ candidateId: cand.id, authorId: user.id, kind: body.kind, body: body.body, ratings: body.ratings }).returning();
      await audit(user.id, "candidate_note_added", `candidate:${cand.id}`, body.kind);
      res.status(201).json(noteDict(n, user.name, user.role, user));
    })
  );
  r.delete(
    "/notes/:nid",
    ah(async (req, res) => {
      const user = me(req);
      const [n] = await db().select().from(candidateNotes).where(eq(candidateNotes.id, intParam(req.params.nid, "note_id"))).limit(1);
      if (!n) throw new HttpError(404, "Note not found");
      await assertStaffCanViewCandidate(user, n.candidateId);
      if (n.authorId !== user.id && user.role !== "admin") throw new HttpError(403, "Only the author or an admin can delete this note");
      await db().delete(candidateNotes).where(eq(candidateNotes.id, n.id));
      await audit(user.id, "candidate_note_deleted", `candidate:${n.candidateId}`, "");
      res.json({ deleted: true });
    })
  );
  r.put(
    "/candidates/:cid/review-status",
    ah(async (req, res) => {
      const user = me(req);
      const cand = await assertStaffCanViewCandidate(user, intParam(req.params.cid, "candidate_id"));
      const { status } = parse(z.object({ status: z.enum(REVIEW_STATUSES) }), req.body ?? {});
      await db()
        .insert(candidateReviews)
        .values({ candidateId: cand.id, status, updatedBy: user.id })
        .onConflictDoUpdate({ target: candidateReviews.candidateId, set: { status, updatedBy: user.id, updatedAt: new Date() } });
      await audit(user.id, "candidate_review_status", `candidate:${cand.id}`, status);
      res.json({ status, updated_by: user.name, updated_at: new Date().toISOString() });
    })
  );

  // ---------- interviews (all sessions in scope) ----------
  r.get(
    "/interviews",
    ah(async (req, res) => {
      const user = me(req);
      const q = parse(
        z.object({ type: z.enum(["mock_interview", "video_interview"]).optional(), status: z.string().optional(), q: z.string().optional() }),
        req.query
      );
      const rows = await directory(user);
      const names = new Map(rows.map((r) => [r.id, r.name]));
      let items = await interviewList(rows.map((r) => r.id), names);
      if (q.type) items = items.filter((i) => i.kind === q.type);
      if (q.status) items = items.filter((i) => (q.status === "completed" ? i.status === "completed" : i.status !== "completed"));
      if (q.q) {
        const s = q.q.toLowerCase();
        items = items.filter((i) => i.candidate_name.toLowerCase().includes(s) || i.title.toLowerCase().includes(s));
      }
      res.json({ items, total: items.length });
    })
  );

  /** Staff view of a candidate's AI video interview report (transcript included; answer audio stays owner-only). */
  r.get(
    "/video-interviews/:id/report",
    ah(async (req, res) => {
      const user = me(req);
      const [s] = await db().select().from(liveInterviewSessions).where(eq(liveInterviewSessions.id, intParam(req.params.id))).limit(1);
      if (!s) throw new HttpError(404, "Video interview not found");
      await assertStaffCanViewCandidate(user, s.userId).catch(() => {
        throw new HttpError(404, "Video interview not found");
      });
      if (s.status !== "completed" || !s.report) throw new HttpError(409, "The report is available once the interview has ended");
      const msgs = await liveMessages(s.id);
      res.json({ session: sessionPublic(s), report: s.report, transcript: msgs.map((m) => ({ ...messagePublic(m, true), audio_url: null, has_audio: false })) });
    })
  );

  // ---------- reports & analytics ----------
  r.get(
    "/reports",
    ah(async (req, res) => {
      const user = me(req);
      const q = parse(
        z.object({
          from: z.string().optional(),
          to: z.string().optional(),
          role: z.string().optional(),
          format: z.enum(["json", "csv"]).default("json"),
        }),
        req.query
      );
      let rows = await directory(user);
      if (q.role) rows = rows.filter((r) => r.target_role.toLowerCase().includes(q.role!.toLowerCase()));
      const names = new Map(rows.map((r) => [r.id, r.name]));
      const from = q.from ? new Date(q.from) : null;
      const to = q.to ? new Date(`${q.to}T23:59:59.999Z`) : null;
      if ((from && isNaN(+from)) || (to && isNaN(+to))) throw new HttpError(422, "from/to must be YYYY-MM-DD dates");
      const inRange = (d: string | null) => !!d && (!from || new Date(d) >= from) && (!to || new Date(d) <= to);
      const sessions = (await interviewList(rows.map((r) => r.id), names)).filter((s) => inRange(s.started_at));

      if (q.format === "csv") {
        const head = ["kind", "id", "candidate_id", "candidate", "title", "target_role", "status", "started_at", "completed_at", "duration_min", "overall", "technical", "communication"];
        const esc = (v: unknown) => {
          const s = v === null || v === undefined ? "" : String(v);
          // neutralise spreadsheet formula injection
          const t = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
          return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
        };
        const lines = [head.join(",")].concat(
          sessions.map((s) =>
            [s.kind, s.id, s.candidate_id, s.candidate_name, s.title, s.target_role, s.status, s.started_at, s.completed_at, s.duration_min, s.overall_score, s.technical_score, s.communication_score].map(esc).join(",")
          )
        );
        await audit(user.id, "report_exported", "reports:csv", `${sessions.length} rows`);
        res.setHeader("Content-Disposition", `attachment; filename="voxprep-interviews.csv"`);
        return res.type("text/csv").send(lines.join("\n"));
      }

      const weekly = new Map<string, { started: number; completed: number; scores: number[] }>();
      for (const s of sessions) {
        const d = new Date(s.started_at!);
        const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
        const k = monday.toISOString().slice(0, 10);
        const w = weekly.get(k) ?? { started: 0, completed: 0, scores: [] };
        w.started += 1;
        if (s.status === "completed") w.completed += 1;
        if (s.overall_score !== null) w.scores.push(s.overall_score);
        weekly.set(k, w);
      }
      const ids = rows.map((r) => r.id);
      const mockIds = sessions.filter((s) => s.kind === "mock_interview").map((s) => s.id);
      const turns = mockIds.length
        ? await db()
            .select({ topic: interviewTurns.topic, difficulty: interviewTurns.difficulty, score: interviewTurns.overallScore, wer: interviewTurns.wer })
            .from(interviewTurns)
            .where(and(inArray(interviewTurns.sessionId, mockIds), isNotNull(interviewTurns.overallScore)))
        : [];
      const attempts = ids.length
        ? await db()
            .select({ topic: questionBank.topic, difficulty: questionBank.difficulty, score: practiceAttempts.overallScore, at: practiceAttempts.createdAt })
            .from(practiceAttempts)
            .innerJoin(questionBank, eq(questionBank.id, practiceAttempts.questionId))
            .where(inArray(practiceAttempts.userId, ids))
        : [];
      const att = attempts.filter((a) => inRange(iso(a.at)));
      const group = (xs: Array<{ key: string; score: number | null }>) => {
        const m = new Map<string, number[]>();
        for (const x of xs) if (x.score !== null) m.set(x.key, [...(m.get(x.key) ?? []), x.score]);
        return [...m.entries()].map(([key, v]) => ({ key, samples: v.length, avg_score: round(v.reduce((a, b) => a + b, 0) / v.length) }));
      };
      const avg = (xs: Array<number | null>) => {
        const v = xs.filter((x): x is number => x !== null);
        return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length) : null;
      };
      const completed = sessions.filter((s) => s.status === "completed");
      const wers = turns.map((t) => t.wer).filter((w): w is number => w !== null);
      res.json({
        filters: { from: q.from ?? null, to: q.to ?? null, role: q.role ?? null },
        candidates: rows.length,
        sessions: sessions.length,
        completion_rate: sessions.length ? round((completed.length / sessions.length) * 100) : null,
        averages: {
          overall: avg(completed.map((s) => s.overall_score)),
          technical: avg(completed.map((s) => s.technical_score)),
          communication: avg(completed.map((s) => s.communication_score)),
        },
        weekly: [...weekly.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([week, w]) => ({ week, started: w.started, completed: w.completed, avg_score: avg(w.scores) })),
        by_type: (["mock_interview", "video_interview"] as const).map((k) => ({
          kind: k,
          sessions: sessions.filter((s) => s.kind === k).length,
          completed: completed.filter((s) => s.kind === k).length,
          avg_score: avg(completed.filter((s) => s.kind === k).map((s) => s.overall_score)),
        })),
        topics: group([...turns.map((t) => ({ key: t.topic, score: t.score })), ...att.map((a) => ({ key: a.topic, score: a.score }))]).sort((a, b) => b.samples - a.samples).slice(0, 20),
        difficulty: group([...turns.map((t) => ({ key: t.difficulty, score: t.score })), ...att.map((a) => ({ key: a.difficulty, score: a.score }))]),
        transcription: {
          answers_with_reference: wers.length,
          mean_wer: wers.length ? round(wers.reduce((a, b) => a + b, 0) / wers.length, 3) : null,
          note: wers.length ? "" : "Word error rate is measured only for answers that have a human-verified reference transcript; none in this range.",
        },
        practice_attempts: att.length,
      });
    })
  );

  // ---------- admin: reviewer assignments ----------
  r.get(
    "/assignments",
    adminOnly,
    ah(async (_req, res) => {
      const rows = await db()
        .select({ a: reviewerAssignments, reviewer: users.name, reviewerEmail: users.email })
        .from(reviewerAssignments)
        .innerJoin(users, eq(users.id, reviewerAssignments.reviewerId))
        .orderBy(desc(reviewerAssignments.createdAt));
      const cids = [...new Set(rows.map((r) => r.a.candidateId))];
      const cands = cids.length ? await db().select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, cids)) : [];
      const cm = new Map(cands.map((c) => [c.id, c]));
      const reviewers = await db().select({ id: users.id, name: users.name, email: users.email, is_active: users.isActive }).from(users).where(eq(users.role, "reviewer")).orderBy(asc(users.name));
      res.json({
        items: rows.map(({ a, reviewer, reviewerEmail }) => ({
          id: a.id,
          reviewer_id: a.reviewerId,
          reviewer_name: reviewer,
          reviewer_email: reviewerEmail,
          candidate_id: a.candidateId,
          candidate_name: cm.get(a.candidateId)?.name ?? `User #${a.candidateId}`,
          candidate_email: cm.get(a.candidateId)?.email ?? "",
          created_at: iso(a.createdAt),
        })),
        reviewers,
      });
    })
  );
  r.post(
    "/assignments",
    adminOnly,
    ah(async (req, res) => {
      const user = me(req);
      const body = parse(z.object({ reviewer_id: z.number().int(), candidate_id: z.number().int() }), req.body ?? {});
      const found = await db().select({ id: users.id, role: users.role }).from(users).where(inArray(users.id, [body.reviewer_id, body.candidate_id]));
      const byId = new Map(found.map((u) => [u.id, u.role]));
      if (byId.get(body.reviewer_id) !== "reviewer") throw new HttpError(422, "reviewer_id must be a user with the reviewer role");
      if (byId.get(body.candidate_id) !== "candidate") throw new HttpError(422, "candidate_id must be a candidate");
      try {
        const [a] = await db().insert(reviewerAssignments).values({ reviewerId: body.reviewer_id, candidateId: body.candidate_id, assignedBy: user.id }).returning();
        await audit(user.id, "reviewer_assigned", `candidate:${body.candidate_id}`, `reviewer:${body.reviewer_id}`);
        res.status(201).json({ id: a.id, reviewer_id: a.reviewerId, candidate_id: a.candidateId, created_at: iso(a.createdAt) });
      } catch (e) {
        if (isUniqueViolation(e)) throw new HttpError(409, "This reviewer is already assigned to this candidate");
        throw e;
      }
    })
  );
  r.delete(
    "/assignments/:aid",
    adminOnly,
    ah(async (req, res) => {
      const user = me(req);
      const [a] = await db().delete(reviewerAssignments).where(eq(reviewerAssignments.id, intParam(req.params.aid, "assignment_id"))).returning();
      if (!a) throw new HttpError(404, "Assignment not found");
      await audit(user.id, "reviewer_unassigned", `candidate:${a.candidateId}`, `reviewer:${a.reviewerId}`);
      res.json({ deleted: true });
    })
  );

  // ---------- activity logs (admin: all; reviewer: assigned candidates only) ----------
  r.get(
    "/activity-logs",
    ah(async (req, res) => {
      const user = me(req);
      const qs = parse(
        z.object({
          action: z.string().optional(),
          role: z.string().optional(),
          user_q: z.string().optional(),
          from: z.string().optional(),
          to: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(200).default(100),
          offset: z.coerce.number().int().min(0).default(0),
        }),
        req.query
      );

      const ids = await scopedIds(user);
      if (ids !== null && ids.length === 0) {
        return void res.json({ items: [], total: 0, scope: "assigned" });
      }

      const conds: SQL[] = [];
      if (ids !== null) {
        const strIds = ids.map(String);
        const candRefs = ids.map((id) => `candidate:${id}`);
        conds.push(
          or(
            inArray(auditLogs.userId, ids),
            and(eq(auditLogs.resourceType, "candidate"), inArray(auditLogs.resourceId, strIds))!,
            inArray(auditLogs.detail, candRefs)
          )!
        );
      }
      if (qs.action?.trim()) conds.push(eq(auditLogs.action, qs.action.trim()));
      if (qs.role?.trim()) {
        const roleVal = qs.role.trim();
        conds.push(or(eq(auditLogs.userRole, roleVal), and(eq(auditLogs.userRole, ""), eq(users.role, roleVal)))!);
      }
      if (qs.user_q?.trim()) {
        const qStr = `%${qs.user_q.trim()}%`;
        conds.push(or(ilike(users.name, qStr), ilike(users.email, qStr))!);
      }
      if (qs.from?.trim()) {
        const d = new Date(qs.from.trim());
        if (!Number.isNaN(d.getTime())) conds.push(gte(auditLogs.createdAt, d));
      }
      if (qs.to?.trim()) {
        const d = new Date(qs.to.trim());
        if (!Number.isNaN(d.getTime())) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(qs.to.trim())) d.setUTCHours(23, 59, 59, 999);
          conds.push(lte(auditLogs.createdAt, d));
        }
      }

      const where = conds.length ? and(...conds) : undefined;
      const [totalRow] = await db()
        .select({ n: count() })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.userId))
        .where(where);
      const rows = await db()
        .select({
          l: auditLogs,
          userName: users.name,
          userEmail: users.email,
          currentRole: users.role,
        })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.userId))
        .where(where)
        .orderBy(desc(auditLogs.id))
        .offset(qs.offset)
        .limit(qs.limit);

      res.json({
        scope: ids === null ? "all" : "assigned",
        total: Number(totalRow?.n ?? 0),
        items: rows.map(({ l, userName, userEmail, currentRole }) => ({
          id: l.id,
          user_id: l.userId,
          user_name: userName ?? null,
          user_email: userEmail ?? null,
          user_role: l.userRole || currentRole || "",
          action: l.action,
          label: ACTION_LABELS[l.action] ?? l.action.replace(/_/g, " "),
          resource: l.resource,
          resource_type: l.resourceType,
          resource_id: l.resourceId,
          detail: l.detail,
          metadata: l.metadata,
          at: iso(l.createdAt),
        })),
      });
    })
  );

  // ---------- admin: AI service status (no secrets) ----------
  r.get(
    "/system",
    adminOnly,
    ah(async (_req, res) => {
      const c = config();
      let health: Awaited<ReturnType<ReturnType<typeof ai>["health"]>> | null = null;
      let error = "";
      try {
        health = await ai().health();
      } catch (e) {
        error = (e as Error)?.message ?? String(e);
      }
      const [qb] = await db().select({ n: count() }).from(questionBank);
      res.json({
        ai_service: { reachable: !!health, error: health ? "" : error.slice(0, 200), url_configured: !!c.aiServiceUrl, token_configured: !!c.aiServiceToken },
        llm: { provider: "groq", configured: !!health?.groq_configured, model: health?.groq_configured ? health.groq_model : "", fallback: "deterministic rubric evaluator" },
        asr: { providers: health?.asr_providers ?? {}, live_preference: c.liveAsrProvider },
        tts: { configured: !!health?.tts_configured, fallback: "browser speech synthesis" },
        storage: { max_upload_mb: c.maxUploadMb, live_recording_retention_days: c.liveRecordingRetentionDays },
        question_bank_size: Number(qb.n),
      });
    })
  );

  return r;
}

function pickClaim(c: typeof resumeClaims.$inferSelect) {
  return { claim_type: c.claimType, title: c.title, claim_text: c.claimText, technologies: c.technologies, practiced_count: c.practicedCount, verified_explained: c.verifiedExplained };
}

function noteDict(n: typeof candidateNotes.$inferSelect, author: string | null, authorRole: string | null, viewer: UserRow) {
  return {
    id: n.id,
    kind: n.kind,
    body: n.body,
    ratings: n.ratings,
    author_id: n.authorId,
    author_name: author ?? "Deleted user",
    author_role: authorRole ?? "",
    created_at: iso(n.createdAt),
    can_delete: n.authorId === viewer.id || viewer.role === "admin",
  };
}

async function interviewList(candidateIds: number[], names: Map<number, string>) {
  if (!candidateIds.length) return [];
  const [mocks, lives, reviewed] = await Promise.all([
    db().select().from(interviewSessions).where(inArray(interviewSessions.userId, candidateIds)),
    db().select().from(liveInterviewSessions).where(inArray(liveInterviewSessions.userId, candidateIds)),
    db()
      .select({ sessionId: interviewTurns.sessionId, reviewer: users.name })
      .from(interviewTurns)
      .innerJoin(users, eq(users.id, interviewTurns.humanReviewerId))
      .where(isNotNull(interviewTurns.humanReviewerId)),
  ]);
  const rev = new Map<number, string>();
  for (const r of reviewed) rev.set(r.sessionId, r.reviewer);
  const out = [
    ...mocks.map((s) => ({
      kind: "mock_interview" as const,
      id: s.id,
      candidate_id: s.userId,
      candidate_name: names.get(s.userId) ?? `User #${s.userId}`,
      title: s.title,
      target_role: s.targetRole,
      interview_type: (s.modes ?? []).map((m) => m.mode).join(", ") || "technical",
      difficulty: s.difficulty,
      status: s.status,
      started_at: iso(s.startedAt),
      completed_at: iso(s.completedAt),
      duration_min: s.durationS ? round(s.durationS / 60) : null,
      overall_score: s.overallScore === null ? null : round(s.overallScore),
      technical_score: s.technicalScore === null ? null : round(s.technicalScore),
      communication_score: s.communicationScore === null ? null : round(s.communicationScore),
      reviewer: rev.get(s.id) ?? null,
    })),
    ...lives.map((s) => {
      const r = (s.report ?? {}) as Record<string, unknown>;
      const n = (v: unknown) => (typeof v === "number" ? round(v) : null);
      const start = s.startedAt ?? s.createdAt;
      return {
        kind: "video_interview" as const,
        id: s.id,
        candidate_id: s.userId,
        candidate_name: names.get(s.userId) ?? `User #${s.userId}`,
        title: s.title,
        target_role: s.targetRole,
        interview_type: s.interviewType,
        difficulty: s.difficulty,
        status: s.status,
        started_at: iso(start),
        completed_at: iso(s.endedAt),
        duration_min: s.endedAt && s.startedAt ? round(Math.max(0, (+s.endedAt - +s.startedAt) / 1000 - s.pausedTotalS) / 60) : null,
        overall_score: n(r.overall_score),
        technical_score: n(r.technical_score),
        communication_score: n(r.communication_score),
        reviewer: null,
      };
    }),
  ];
  return out.sort((a, b) => (b.started_at ?? "").localeCompare(a.started_at ?? ""));
}

