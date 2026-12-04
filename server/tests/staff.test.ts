/** /api/staff/*: assignment-based reviewer access, CV preview, notes, review status, reports. */
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../src/db/client.js";
import { interviewSessions, liveInterviewSessions } from "../src/db/schema/index.js";
import { setupTestDb, signup, teardownTestDb, type Headers, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
type U = { h: Headers; id: number };
let admin: U, rev: U, rev2: U, alice: U, bob: U;
let aliceCv: number;
let liveId: number;
const api = () => request(ctx.app);

beforeAll(async () => {
  ctx = await setupTestDb();
  admin = await signup(ctx.app, "admin");
  rev = await signup(ctx.app, "reviewer");
  rev2 = await signup(ctx.app, "reviewer");
  alice = await signup(ctx.app);
  bob = await signup(ctx.app);
  const up = await api()
    .post("/api/workspace/resumes")
    .set(alice.h)
    .attach("file", Buffer.from("Alice Example\nSkills: Python, PostgreSQL, Docker\nBuilt a FastAPI billing service."), { filename: "alice cv.txt", contentType: "text/plain" });
  expect(up.status).toBe(201);
  aliceCv = up.body.id;
  await db().insert(interviewSessions).values([
    { userId: alice.id, title: "=cmd|' /C calc'!A0", status: "completed", overallScore: 62, technicalScore: 60, communicationScore: 66, completedAt: new Date("2026-01-05") , startedAt: new Date("2026-01-05")},
    { userId: alice.id, title: "Round 2", status: "completed", overallScore: 78, technicalScore: 80, communicationScore: 74, completedAt: new Date("2026-02-05"), startedAt: new Date("2026-02-05") },
    { userId: bob.id, title: "Bob only", status: "in_progress" },
  ]);
  const [l] = await db()
    .insert(liveInterviewSessions)
    .values({ userId: alice.id, title: "Video", targetRole: "Backend", status: "completed", plan: { topics: [] } as never, report: { overall_score: 70, technical_score: 72, communication_score: 68, problem_solving_score: 65 }, overallScore: 70, endedAt: new Date("2026-03-01") })
    .returning();
  liveId = l.id;
});
afterAll(teardownTestDb);

describe("role gate", () => {
  it("candidates and anonymous users cannot use any staff endpoint", async () => {
    for (const p of ["/api/staff/overview", "/api/staff/candidates", `/api/staff/candidates/${alice.id}`, "/api/staff/interviews", "/api/staff/reports", "/api/staff/assignments", "/api/staff/system"]) {
      expect((await api().get(p).set(alice.h)).status, p).toBe(403);
      expect((await api().get(p)).status, p).toBe(401);
    }
  });
});

describe("reviewer access is assignment-based", () => {
  it("an unassigned reviewer sees nothing and gets 404 for a candidate", async () => {
    const dir = await api().get("/api/staff/candidates").set(rev.h);
    expect(dir.body).toMatchObject({ total: 0, scope: "assigned" });
    for (const p of [`/api/staff/candidates/${alice.id}`, `/api/staff/candidates/${alice.id}/performance`, `/api/staff/candidates/${alice.id}/notes`, `/api/staff/candidates/${alice.id}/resumes/${aliceCv}/file`, `/api/staff/video-interviews/${liveId}/report`]) {
      expect((await api().get(p).set(rev.h)).status, p).toBe(404);
    }
    expect((await api().put(`/api/staff/candidates/${alice.id}/review-status`).set(rev.h).send({ status: "ready" })).status).toBe(404);
    expect((await api().post(`/api/staff/candidates/${alice.id}/notes`).set(rev.h).send({ body: "hello there" })).status).toBe(404);
    expect((await api().get(`/api/interviews/1`).set(rev.h)).status).toBe(404);
  });

  it("only admins manage assignments, with validation", async () => {
    expect((await api().post("/api/staff/assignments").set(rev.h).send({ reviewer_id: rev.id, candidate_id: alice.id })).status).toBe(403);
    expect((await api().post("/api/staff/assignments").set(admin.h).send({ reviewer_id: alice.id, candidate_id: bob.id })).status).toBe(422);
    expect((await api().post("/api/staff/assignments").set(admin.h).send({ reviewer_id: rev.id, candidate_id: rev2.id })).status).toBe(422);
    const a = await api().post("/api/staff/assignments").set(admin.h).send({ reviewer_id: rev.id, candidate_id: alice.id });
    expect(a.status).toBe(201);
    expect((await api().post("/api/staff/assignments").set(admin.h).send({ reviewer_id: rev.id, candidate_id: alice.id })).status).toBe(409);
    const list = await api().get("/api/staff/assignments").set(admin.h);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.reviewers.map((r: { id: number }) => r.id)).toEqual(expect.arrayContaining([rev.id, rev2.id]));
  });

  it("an assigned reviewer sees exactly their candidates", async () => {
    const dir = await api().get("/api/staff/candidates").set(rev.h);
    expect(dir.body.items.map((i: { id: number }) => i.id)).toEqual([alice.id]);
    expect(dir.body.items[0]).toMatchObject({ completed_interviews: 3, latest_score: 70, cv: { id: aliceCv } });
    expect((await api().get(`/api/staff/candidates/${bob.id}`).set(rev.h)).status).toBe(404);
    expect((await api().get("/api/staff/candidates").set(rev2.h)).body.total).toBe(0);
    const admins = await api().get("/api/staff/candidates").set(admin.h);
    expect(admins.body.items.map((i: { id: number }) => i.id)).toEqual(expect.arrayContaining([alice.id, bob.id]));
    expect((await api().get("/api/staff/candidates?performance=none").set(admin.h)).body.items.map((i: { id: number }) => i.id)).toEqual([bob.id]);

    const p = await api().get(`/api/staff/candidates/${alice.id}`).set(rev.h);
    expect(p.status).toBe(200);
    expect(p.body.cv).toMatchObject({ filename: "alice_cv.txt", previewable: true, can_download: false });
    expect(p.body.performance.trend.status).toBe("improving");
    expect(p.body.performance.interview_series).toHaveLength(3);
    const iv = await api().get("/api/staff/interviews").set(rev.h);
    expect(iv.body.items.every((i: { candidate_id: number }) => i.candidate_id === alice.id)).toBe(true);
    expect((await api().get(`/api/staff/video-interviews/${liveId}/report`).set(rev.h)).status).toBe(200);
  });

  it("CV preview is inline; download is admin-only; both are audited", async () => {
    const v = await api().get(`/api/staff/candidates/${alice.id}/resumes/${aliceCv}/file`).set(rev.h);
    expect(v.status).toBe(200);
    expect(v.headers["content-disposition"]).toMatch(/^inline/);
    expect(v.headers["content-security-policy"]).toContain("sandbox");
    expect(v.text).toContain("FastAPI billing");
    expect((await api().get(`/api/staff/candidates/${alice.id}/resumes/${aliceCv}/file?download=1`).set(rev.h)).status).toBe(403);
    const d = await api().get(`/api/staff/candidates/${alice.id}/resumes/${aliceCv}/file?download=1`).set(admin.h);
    expect(d.headers["content-disposition"]).toMatch(/^attachment/);
    // a resume id belonging to someone else is not reachable through alice's path
    expect((await api().get(`/api/staff/candidates/${bob.id}/resumes/${aliceCv}/file`).set(admin.h)).status).toBe(404);
  });

  it("notes and review status", async () => {
    const n = await api().post(`/api/staff/candidates/${alice.id}/notes`).set(rev.h).send({ kind: "evaluation", body: "Strong SQL, weak on caching.", ratings: { technical: 4 } });
    expect(n.status).toBe(201);
    expect((await api().post(`/api/staff/candidates/${alice.id}/notes`).set(rev.h).send({ body: "x" })).status).toBe(422);
    const an = await api().post(`/api/staff/candidates/${alice.id}/notes`).set(admin.h).send({ body: "Admin note here" });
    // reviewer cannot delete the admin's note; admin can delete anyone's
    expect((await api().delete(`/api/staff/notes/${an.body.id}`).set(rev.h)).status).toBe(403);
    expect((await api().delete(`/api/staff/notes/${n.body.id}`).set(admin.h)).status).toBe(200);
    expect((await api().get(`/api/staff/candidates/${alice.id}/notes`).set(rev.h)).body.items).toHaveLength(1);

    expect((await api().put(`/api/staff/candidates/${alice.id}/review-status`).set(rev.h).send({ status: "great" })).status).toBe(422);
    await api().put(`/api/staff/candidates/${alice.id}/review-status`).set(rev.h).send({ status: "shortlisted" }).expect(200);
    expect((await api().get(`/api/staff/candidates/${alice.id}`).set(rev.h)).body.review.status).toBe("shortlisted");
    expect((await api().get("/api/staff/candidates?review_status=shortlisted").set(admin.h)).body.items.map((i: { id: number }) => i.id)).toEqual([alice.id]);
  });
});

describe("overview, reports, system", () => {
  it("overview counts are scoped", async () => {
    const a = (await api().get("/api/staff/overview").set(admin.h)).body;
    expect(a).toMatchObject({ scope: "all", candidates: 2, interviews: { total: 4, completed: 3, in_progress: 1 } });
    expect(a.system_activity.length).toBeGreaterThan(0);
    const r = (await api().get("/api/staff/overview").set(rev.h)).body;
    expect(r).toMatchObject({ scope: "assigned", candidates: 1, interviews: { total: 3 } });
    expect(r.system_activity).toEqual([]);
  });

  it("reports filter by date and export CSV safely", async () => {
    const all = (await api().get("/api/staff/reports").set(admin.h)).body;
    expect(all.completion_rate).toBe(75);
    const jan = (await api().get("/api/staff/reports?from=2026-01-01&to=2026-01-31").set(admin.h)).body;
    expect(jan.sessions).toBe(1);
    expect((await api().get("/api/staff/reports?from=nope").set(admin.h)).status).toBe(422);
    const csv = await api().get("/api/staff/reports?format=csv").set(admin.h);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.text).toContain("'=cmd");
    expect(csv.text).not.toMatch(/,=cmd/);
  });

  it("system status is admin-only and exposes no secrets", async () => {
    expect((await api().get("/api/staff/system").set(rev.h)).status).toBe(403);
    const s = await api().get("/api/staff/system").set(admin.h);
    expect(s.status).toBe(200);
    expect(JSON.stringify(s.body)).not.toContain(process.env.AI_SERVICE_TOKEN!);
  });

  it("activity logs are scoped for reviewers and blocked for candidates", async () => {
    expect((await api().get("/api/staff/activity-logs").set(alice.h)).status).toBe(403);
    const revLogs = await api().get("/api/staff/activity-logs").set(rev.h);
    expect(revLogs.status).toBe(200);
    expect(revLogs.body.scope).toBe("assigned");
    // Reviewer should never see Bob's unassigned activity
    const bobRefs = revLogs.body.items.filter(
      (x: { user_id: number | null; resource: string }) => x.user_id === bob.id || x.resource === `candidate:${bob.id}`
    );
    expect(bobRefs).toHaveLength(0);
    // Reviewer sees Alice's assigned activity (e.g., candidate_profile_viewed / candidate_note_added)
    expect(
      revLogs.body.items.some(
        (x: { action: string; resource: string }) => x.action === "candidate_profile_viewed" && x.resource === `candidate:${alice.id}`
      )
    ).toBe(true);

    const adminLogs = await api().get("/api/staff/activity-logs").set(admin.h);
    expect(adminLogs.status).toBe(200);
    expect(adminLogs.body.scope).toBe("all");
  });
});

describe("candidate's own performance", () => {
  it("explains when there is not enough history", async () => {
    const p = (await api().get("/api/workspace/performance").set(bob.h)).body;
    expect(p.trend.status).toBe("insufficient_history");
    expect(p.averages.overall).toBeNull();
  });
});
