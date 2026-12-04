/** Admin analytics/users/settings/interviews, QA assignments, role changes + session revocation, audit logs. */
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../src/db/client.js";
import { appSettings, auditLogs, datasets, interviewSessions, qaAssignments, users } from "../src/db/schema/index.js";
import { setupTestDb, signup, teardownTestDb, type Headers, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let admin: { h: Headers; id: number; email: string };
let reviewer: { h: Headers; id: number; email: string };
let reviewer2: { h: Headers; id: number; email: string };
let cand: { h: Headers; id: number; email: string };
let dsId: number;

beforeAll(async () => {
  ctx = await setupTestDb();
  admin = await signup(ctx.app, "admin");
  reviewer = await signup(ctx.app, "reviewer");
  reviewer2 = await signup(ctx.app, "reviewer");
  cand = await signup(ctx.app, "candidate");
  const [ds] = await db().insert(datasets).values({ ownerId: admin.id, name: "speech-test" }).returning();
  dsId = ds.id;
});
afterAll(teardownTestDb);

const api = () => request(ctx.app);

describe("RBAC", () => {
  const endpoints: Array<[string, string, object?]> = [
    ["get", "/api/admin/analytics"],
    ["get", "/api/admin/users"],
    ["patch", "/api/admin/users/1", { role: "admin" }],
    ["patch", "/api/admin/users/1/role", { role: "admin" }],
    ["get", "/api/admin/audit-logs"],
    ["get", "/api/qa/assignments"],
    ["post", "/api/qa/assignments", { title: "xyz", dataset_id: 1, assignee_id: 1 }],
    ["patch", "/api/qa/assignments/1", { status: "open" }],
    ["get", "/api/admin/settings"],
    ["put", "/api/admin/settings", { settings: { a: 1 } }],
    ["get", "/api/admin/interviews"],
  ];

  it("candidate gets 403 on every admin/QA endpoint", async () => {
    for (const [m, path, body] of endpoints) {
      const req = (api() as unknown as Record<string, (p: string) => request.Test>)[m](path).set(cand.h);
      const r = body ? await req.send(body) : await req;
      expect(r.status, `${m} ${path}`).toBe(403);
      expect(r.body).toEqual({ detail: "Insufficient permissions" });
    }
  });

  it("unauthenticated gets 401", async () => {
    expect((await api().get("/api/admin/analytics")).status).toBe(401);
  });

  it("reviewers cannot read global analytics, the user list or every interview (they get scoped /api/staff views)", async () => {
    for (const p of ["/api/admin/analytics", "/api/admin/users", "/api/admin/interviews"]) {
      expect((await api().get(p).set(reviewer.h)).status, p).toBe(403);
    }
    expect((await api().get("/api/qa/assignments").set(reviewer.h)).status).toBe(200);
    expect((await api().get("/api/admin/settings").set(reviewer.h)).status).toBe(403);
    expect((await api().put("/api/admin/settings").set(reviewer.h).send({ settings: {} })).status).toBe(403);
    expect((await api().get("/api/admin/audit-logs").set(reviewer.h)).status).toBe(403);
    expect((await api().patch(`/api/admin/users/${cand.id}`).set(reviewer.h).send({ role: "admin" })).status).toBe(403);
    expect((await api().patch(`/api/admin/users/${cand.id}/role`).set(reviewer.h).send({ role: "admin" })).status).toBe(403);
    expect(
      (await api().post("/api/qa/assignments").set(reviewer.h).send({ title: "abc", dataset_id: dsId, assignee_id: reviewer.id })).status
    ).toBe(403);
  });
});

describe("analytics", () => {
  it("returns counts with the expected shape", async () => {
    await db().insert(interviewSessions).values([
      { userId: cand.id, title: "s1", status: "completed", overallScore: 70 },
      { userId: cand.id, title: "s2", overallScore: 81 },
    ]);
    const r = await api().get("/api/admin/analytics").set(admin.h);
    expect(r.status).toBe(200);
    expect(r.body.users.total).toBeGreaterThanOrEqual(4);
    expect(r.body.users.by_role).toMatchObject({ candidate: expect.any(Number), reviewer: 2, admin: 1 });
    expect(r.body.interviews).toEqual({ total: 2, completed: 1, avg_score: 75.5 });
    expect(r.body.ml_lab).toMatchObject({ datasets: 1, samples: 0, regressions: 0, flagged_regressions: 0 });
    expect(Object.keys(r.body.qa).sort()).toEqual(["approved_annotations", "open_assignments", "pending_annotations", "rejected_annotations"]);
  });
});

describe("users list", () => {
  it("filters by role, is_active, q and paginates", async () => {
    const all = await api().get("/api/admin/users").set(admin.h);
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ page: 1, page_size: 25 });
    expect(all.body.items[0]).toEqual({
      id: expect.any(Number),
      email: expect.any(String),
      name: expect.any(String),
      role: expect.any(String),
      is_active: true,
      created_at: expect.any(String),
    });
    const ids = all.body.items.map((u: { id: number }) => u.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));

    const revs = await api().get("/api/admin/users?role=reviewer").set(admin.h);
    expect(revs.body.total).toBe(2);
    expect(revs.body.items.every((u: { role: string }) => u.role === "reviewer")).toBe(true);

    const q = await api().get(`/api/admin/users?q=${encodeURIComponent(admin.email.slice(0, 8).toUpperCase())}`).set(admin.h);
    expect(q.body.items.map((u: { id: number }) => u.id)).toContain(admin.id);

    const page = await api().get("/api/admin/users?page=2&page_size=1").set(admin.h);
    expect(page.body.items).toHaveLength(1);
    expect(page.body.items[0].id).toBe(ids[1]);
    expect(page.body.total).toBe(all.body.total);

    const inactive = await api().get("/api/admin/users?is_active=false").set(admin.h);
    expect(inactive.body.total).toBe(0);
  });

  it("validates query params with 422", async () => {
    expect((await api().get("/api/admin/users?page=0").set(admin.h)).status).toBe(422);
    expect((await api().get("/api/admin/users?page_size=101").set(admin.h)).status).toBe(422);
    expect((await api().get("/api/admin/users?is_active=maybe").set(admin.h)).status).toBe(422);
  });
});

describe("user updates and session revocation", () => {
  it("role change via PATCH /admin/users/:id revokes the target's existing token", async () => {
    const u = await signup(ctx.app, "candidate");
    expect((await api().get("/api/auth/me").set(u.h)).status).toBe(200);
    const r = await api().patch(`/api/admin/users/${u.id}`).set(admin.h).send({ role: "reviewer" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ id: u.id, email: u.email, name: "candidate user", role: "reviewer", is_active: true });
    expect((await api().get("/api/auth/me").set(u.h)).status).toBe(401);
    // A fresh login works and carries the new role.
    const login = await api().post("/api/auth/login").send({ email: u.email, password: "Passw0rd!x" });
    expect(login.body.role).toBe("reviewer");
    const [log] = await db().select().from(auditLogs).where(eq(auditLogs.resource, `user:${u.id}`)).orderBy(auditLogs.id);
    expect(log).toBeDefined();
    const logs = await db().select().from(auditLogs).where(eq(auditLogs.action, "user_updated"));
    expect(logs.some((l) => l.detail === "role=reviewer,active=True")).toBe(true);
  });

  it("PATCH /admin/users/:id/role changes role and revokes the token", async () => {
    const u = await signup(ctx.app, "candidate");
    const r = await api().patch(`/api/admin/users/${u.id}/role`).set(admin.h).send({ role: "admin" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ id: u.id, role: "admin" });
    expect((await api().get("/api/auth/me").set(u.h)).status).toBe(401);
    const logs = await db().select().from(auditLogs).where(eq(auditLogs.action, "set_role"));
    expect(logs.some((l) => l.resource === `user:${u.id}` && l.detail === "admin")).toBe(true);
  });

  it("deactivation revokes the token; reactivation restores login", async () => {
    const u = await signup(ctx.app, "candidate");
    const r = await api().patch(`/api/admin/users/${u.id}`).set(admin.h).send({ is_active: false });
    expect(r.status).toBe(200);
    expect(r.body.is_active).toBe(false);
    const [row] = await db().select().from(users).where(eq(users.id, u.id));
    expect(row.tokenVersion).toBe(1);
    expect((await api().get("/api/auth/me").set(u.h)).status).toBe(401);
    expect((await api().post("/api/auth/login").send({ email: u.email, password: "Passw0rd!x" })).status).toBe(401);
    await api().patch(`/api/admin/users/${u.id}`).set(admin.h).send({ is_active: true });
    expect((await api().post("/api/auth/login").send({ email: u.email, password: "Passw0rd!x" })).status).toBe(200);
  });

  it("an unchanged role does not revoke sessions", async () => {
    const u = await signup(ctx.app, "candidate");
    expect((await api().patch(`/api/admin/users/${u.id}`).set(admin.h).send({ role: "candidate" })).status).toBe(200);
    expect((await api().get("/api/auth/me").set(u.h)).status).toBe(200);
  });

  it("rejects invalid roles, missing users and self-deactivation", async () => {
    const bad = await api().patch(`/api/admin/users/${cand.id}`).set(admin.h).send({ role: "superuser" });
    expect(bad.status).toBe(422);
    expect(bad.body.detail).toBe("Invalid role");
    expect((await api().patch(`/api/admin/users/${cand.id}/role`).set(admin.h).send({ role: "root" })).status).toBe(422);
    expect((await api().patch(`/api/admin/users/${cand.id}/role`).set(admin.h).send({})).status).toBe(422);
    expect((await api().patch("/api/admin/users/999999").set(admin.h).send({ role: "admin" })).status).toBe(404);
    expect((await api().patch("/api/admin/users/999999/role").set(admin.h).send({ role: "admin" })).status).toBe(404);
    expect((await api().patch("/api/admin/users/abc").set(admin.h).send({})).status).toBe(422);
    const self = await api().patch(`/api/admin/users/${admin.id}`).set(admin.h).send({ is_active: false });
    expect(self.status).toBe(422);
    expect(self.body.detail).toBe("Admins cannot deactivate themselves");
    const [row] = await db().select().from(users).where(eq(users.id, cand.id));
    expect(row.role).toBe("candidate");
    expect((await api().get("/api/auth/me").set(cand.h)).status).toBe(200);
  });
});

describe("QA assignments", () => {
  let qaId: number;

  it("admin creates an assignment (201) with the full shape and audit entry", async () => {
    const r = await api()
      .post("/api/qa/assignments")
      .set(admin.h)
      .send({ title: "  Review speech-test dataset ", dataset_id: dsId, assignee_id: reviewer.id, priority: "high", notes: " n " });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({
      id: expect.any(Number),
      title: "Review speech-test dataset",
      dataset_id: dsId,
      dataset_name: "speech-test",
      assignee_id: reviewer.id,
      assignee_name: "reviewer user",
      assignee_email: reviewer.email,
      assigned_by: admin.id,
      status: "open",
      priority: "high",
      due_date: null,
      notes: "n",
      created_at: expect.any(String),
    });
    qaId = r.body.id;
    const logs = await db().select().from(auditLogs).where(eq(auditLogs.resource, `qa:${qaId}`));
    expect(logs.map((l) => [l.action, l.detail])).toContainEqual(["qa_assigned", `assignee=${reviewer.email}`]);
  });

  it("validates create input", async () => {
    const base = { title: "Valid title", dataset_id: dsId, assignee_id: reviewer.id };
    const pr = await api().post("/api/qa/assignments").set(admin.h).send({ ...base, priority: "urgent" });
    expect(pr.status).toBe(422);
    expect(pr.body.detail).toBe("priority must be low, medium, or high");
    expect((await api().post("/api/qa/assignments").set(admin.h).send({ ...base, title: "ab" })).status).toBe(422);
    expect((await api().post("/api/qa/assignments").set(admin.h).send({ ...base, dataset_id: 999999 })).status).toBe(404);
    const asg = await api().post("/api/qa/assignments").set(admin.h).send({ ...base, assignee_id: cand.id });
    expect(asg.status).toBe(422);
    expect(asg.body.detail).toBe("Assignee must be a reviewer or admin");
    const [deleted] = await db().insert(datasets).values({ ownerId: admin.id, name: "gone", deletedAt: new Date() }).returning();
    expect((await api().post("/api/qa/assignments").set(admin.h).send({ ...base, dataset_id: deleted.id })).status).toBe(404);
  });

  it("reviewers only see their own assignments; admin sees all; status filter works", async () => {
    await db()
      .insert(qaAssignments)
      .values({ title: "other", datasetId: dsId, assigneeId: reviewer2.id, assignedBy: admin.id, status: "completed" });
    const mine = await api().get("/api/qa/assignments").set(reviewer.h);
    expect(mine.body.map((x: { id: number }) => x.id)).toEqual([qaId]);
    const all = await api().get("/api/qa/assignments").set(admin.h);
    expect(all.body).toHaveLength(2);
    const done = await api().get("/api/qa/assignments?status=completed").set(admin.h);
    expect(done.body.map((x: { assignee_id: number }) => x.assignee_id)).toEqual([reviewer2.id]);
  });

  it("assignee reviewer can update; other reviewer 403; invalid values 422", async () => {
    const ok = await api().patch(`/api/qa/assignments/${qaId}`).set(reviewer.h).send({ status: "in_review", notes: " looking " });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ id: qaId, status: "in_review", priority: "high", notes: "looking" });
    const forbidden = await api().patch(`/api/qa/assignments/${qaId}`).set(reviewer2.h).send({ status: "completed" });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.detail).toBe("Cannot modify another reviewer's assignment");
    const st = await api().patch(`/api/qa/assignments/${qaId}`).set(admin.h).send({ status: "done" });
    expect(st.status).toBe(422);
    expect(st.body.detail).toBe("Invalid status");
    const pr = await api().patch(`/api/qa/assignments/${qaId}`).set(admin.h).send({ priority: "urgent" });
    expect(pr.status).toBe(422);
    expect(pr.body.detail).toBe("Invalid priority");
    expect((await api().patch("/api/qa/assignments/999999").set(admin.h).send({})).status).toBe(404);
    const [row] = await db().select().from(qaAssignments).where(eq(qaAssignments.id, qaId));
    expect(row.status).toBe("in_review");
    const logs = await db().select().from(auditLogs).where(eq(auditLogs.action, "qa_updated"));
    expect(logs.some((l) => l.resource === `qa:${qaId}` && l.detail === "in_review")).toBe(true);
  });

  it("status/priority are also enforced by DB CHECK constraints", async () => {
    await expect(
      db().insert(qaAssignments).values({ title: "x", datasetId: dsId, assigneeId: reviewer.id, assignedBy: admin.id, status: "done" })
    ).rejects.toThrow();
    await expect(
      db().insert(qaAssignments).values({ title: "x", datasetId: dsId, assigneeId: reviewer.id, assignedBy: admin.id, priority: "urgent" })
    ).rejects.toThrow();
  });
});

describe("settings", () => {
  it("PUT upserts (in one transaction), GET returns unwrapped values, values persist", async () => {
    const before = await api().get("/api/admin/settings").set(admin.h);
    expect(before.status).toBe(200);
    const r = await api()
      .put("/api/admin/settings")
      .set(admin.h)
      .send({ settings: { default_question_count: 6, brand_new: "hello", nested: { a: 1 }, flag: true } });
    expect(r.status).toBe(200);
    const byKey = Object.fromEntries(r.body.map((s: { key: string; value: unknown }) => [s.key, s.value]));
    expect(byKey).toMatchObject({ default_question_count: 6, brand_new: "hello", nested: { a: 1 }, flag: true });
    const keys = r.body.map((s: { key: string }) => s.key);
    expect(keys).toEqual([...keys].sort());
    expect(r.body[0]).toEqual({ key: expect.any(String), value: expect.anything(), description: expect.any(String), updated_at: expect.any(String) });

    const [row] = await db().select().from(appSettings).where(eq(appSettings.key, "brand_new"));
    expect(row.value).toEqual({ value: "hello" });
    expect(row.updatedBy).toBe(admin.id);
    const again = await api().get("/api/admin/settings").set(admin.h);
    expect(again.body.find((s: { key: string }) => s.key === "default_question_count").value).toBe(6);

    const logs = await db().select().from(auditLogs).where(eq(auditLogs.action, "settings_updated"));
    expect(logs.at(-1)?.detail).toBe("brand_new,default_question_count,flag,nested");
  });

  it("rejects invalid bodies and rolls back the whole batch", async () => {
    expect((await api().put("/api/admin/settings").set(admin.h).send({})).status).toBe(422);
    expect((await api().put("/api/admin/settings").set(admin.h).send({ settings: { a: [1, 2] } })).status).toBe(422);
    expect((await api().put("/api/admin/settings").set(admin.h).send({ settings: { a: null } })).status).toBe(422);
    const r = await api()
      .put("/api/admin/settings")
      .set(admin.h)
      .send({ settings: { rollback_probe: 1, ["k".repeat(121)]: 2 } });
    expect(r.status).toBe(422);
    expect(await db().select().from(appSettings).where(eq(appSettings.key, "rollback_probe"))).toHaveLength(0);
  });
});

describe("admin interviews", () => {
  it("lists recent interviews with candidate names (admin only)", async () => {
    const r = await api().get("/api/admin/interviews").set(admin.h);
    expect(r.status).toBe(200);
    expect(r.body.length).toBeGreaterThanOrEqual(2);
    expect(r.body[0]).toEqual({
      id: expect.any(Number),
      title: expect.any(String),
      target_role: "Software Engineer",
      candidate_id: cand.id,
      candidate_name: "candidate user",
      status: expect.any(String),
      technical_score: null,
      communication_score: null,
      started_at: expect.any(String),
    });
  });
});

describe("audit logs", () => {
  it("admin reads logs (newest first) with action filter and paging", async () => {
    const r = await api().get("/api/admin/audit-logs").set(admin.h);
    expect(r.status).toBe(200);
    expect(r.body.some((x: { action: string }) => x.action === "login")).toBe(true);
    const ids = r.body.map((x: { id: number }) => x.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(r.body[0]).toMatchObject({
      id: expect.any(Number),
      user_id: expect.anything(),
      user_role: expect.any(String),
      action: expect.any(String),
      resource: expect.any(String),
      resource_type: expect.any(String),
      resource_id: expect.any(String),
      detail: expect.any(String),
      metadata: expect.any(Object),
      at: expect.any(String),
    });
    const byRole = await api().get("/api/admin/audit-logs?role=admin").set(admin.h);
    expect(byRole.status).toBe(200);
    expect(byRole.body.every((x: { user_role: string }) => x.user_role === "admin")).toBe(true);
    const byUser = await api().get(`/api/admin/audit-logs?user_q=${encodeURIComponent(admin.email)}`).set(admin.h);
    expect(byUser.status).toBe(200);
    expect(byUser.body.length).toBeGreaterThan(0);
    expect(byUser.headers["x-request-id"]).toBeTruthy();
    const f = await api().get("/api/admin/audit-logs?action=login&limit=2&offset=1").set(admin.h);
    expect(f.body.length).toBeLessThanOrEqual(2);
    expect(f.body.every((x: { action: string }) => x.action === "login")).toBe(true);
    expect((await api().get("/api/admin/audit-logs?limit=501").set(admin.h)).status).toBe(422);
    expect((await api().get("/api/admin/audit-logs?offset=-1").set(admin.h)).status).toBe(422);
  });
});
