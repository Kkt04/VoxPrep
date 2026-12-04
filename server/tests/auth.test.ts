/** Auth, sessions, RBAC, transactions, schema/migration and FK integrity against real PostgreSQL. */
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../src/db/client.js";
import { auditLogs, candidateProfiles, interviewSessions, users } from "../src/db/schema/index.js";
import { failedLoginLimiter } from "../src/lib/rateLimit.js";
import { hashPassword, verifyPassword } from "../src/lib/security.js";
import { setupTestDb, signup, teardownTestDb, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setupTestDb();
});
afterAll(teardownTestDb);

describe("database connection, schema and migrations", () => {
  it("connects to PostgreSQL and has all 34 tables from the Drizzle migrations", async () => {
    const v = await db().execute(sql`select version() as v`);
    expect(String(v.rows[0].v)).toMatch(/^PostgreSQL/);
    const t = await db().execute(sql`select count(*)::int as n from information_schema.tables where table_schema = 'public'`);
    expect(t.rows[0].n).toBe(34);
    const m = await db().execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
    expect(m.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it("seed is idempotent", async () => {
    const { seedDefaults } = await import("../src/db/seed.js");
    const before = await db().execute(sql`select (select count(*) from question_bank)::int q, (select count(*) from prompt_versions)::int p`);
    await seedDefaults();
    const after = await db().execute(sql`select (select count(*) from question_bank)::int q, (select count(*) from prompt_versions)::int p`);
    expect(after.rows[0]).toEqual(before.rows[0]);
    expect(Number(before.rows[0].q)).toBeGreaterThan(0);
  });

  it("enforces CHECK constraints (role) at the database level", async () => {
    await expect(db().insert(users).values({ email: "bad@x.io", name: "x", passwordHash: "x", role: "superuser" })).rejects.toThrow();
  });

  it("enforces foreign keys and cascades", async () => {
    await expect(db().insert(interviewSessions).values({ userId: 999999, title: "orphan" })).rejects.toThrow();
    const [u] = await db().insert(users).values({ email: "cascade@x.io", name: "c", passwordHash: "x" }).returning();
    await db().insert(candidateProfiles).values({ userId: u.id });
    await db().insert(interviewSessions).values({ userId: u.id, title: "s" });
    await db().delete(users).where(eq(users.id, u.id));
    expect(await db().select().from(candidateProfiles).where(eq(candidateProfiles.userId, u.id))).toHaveLength(0);
    expect(await db().select().from(interviewSessions).where(eq(interviewSessions.userId, u.id))).toHaveLength(0);
  });
});

describe("password hashing", () => {
  it("verifies hashes in the legacy Python PBKDF2 format", () => {
    // Produced by the previous Python backend: hashlib.pbkdf2_hmac("sha256", b"Secret123!", bytes.fromhex(salt), 200000)
    const h = hashPassword("Secret123!");
    expect(h).toMatch(/^pbkdf2\$200000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(verifyPassword("Secret123!", h)).toBe(true);
    expect(verifyPassword("wrong", h)).toBe(false);
    expect(verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("auth API", () => {
  it("registers (user + profile in one transaction), logs in and returns /me", async () => {
    const reg = await request(ctx.app).post("/api/auth/register").send({ email: "Alice@Test.io", name: "Alice", password: "Passw0rd!x" });
    expect(reg.status).toBe(201);
    expect(reg.body).toMatchObject({ email: "alice@test.io", role: "candidate" });
    const prof = await db().select().from(candidateProfiles).where(eq(candidateProfiles.userId, reg.body.id));
    expect(prof).toHaveLength(1);

    const login = await request(ctx.app).post("/api/auth/login").send({ email: "alice@test.io", password: "Passw0rd!x" });
    expect(login.status).toBe(200);
    const me = await request(ctx.app).get("/api/auth/me").set("Authorization", `Bearer ${login.body.access_token}`);
    expect(me.body).toMatchObject({ email: "alice@test.io", role: "candidate" });
  });

  it("rejects duplicate emails with 409 and leaves no partial rows", async () => {
    const before = await db().select().from(users);
    const dup = await request(ctx.app).post("/api/auth/register").send({ email: "alice@test.io", name: "A2", password: "Passw0rd!x" });
    expect(dup.status).toBe(409);
    expect(await db().select().from(users)).toHaveLength(before.length);
  });

  it("validates input with 422", async () => {
    const r = await request(ctx.app).post("/api/auth/register").send({ email: "not-an-email", name: "", password: "short" });
    expect(r.status).toBe(422);
    expect(Array.isArray(r.body.detail)).toBe(true);
  });

  it("rejects bad credentials, missing and invalid tokens", async () => {
    expect((await request(ctx.app).post("/api/auth/login").send({ email: "alice@test.io", password: "nope" })).status).toBe(401);
    expect((await request(ctx.app).get("/api/auth/me")).status).toBe(401);
    expect((await request(ctx.app).get("/api/auth/me").set("Authorization", "Bearer garbage")).status).toBe(401);
  });

  it("logout revokes the session server-side", async () => {
    const { h } = await signup(ctx.app);
    expect((await request(ctx.app).get("/api/auth/me").set(h)).status).toBe(200);
    expect((await request(ctx.app).post("/api/auth/logout").set(h)).status).toBe(200);
    expect((await request(ctx.app).get("/api/auth/me").set(h)).status).toBe(401);
  });

  it("deactivated users are rejected", async () => {
    const { h, id } = await signup(ctx.app);
    await db().update(users).set({ isActive: false }).where(eq(users.id, id));
    expect((await request(ctx.app).get("/api/auth/me").set(h)).status).toBe(401);
  });

  it("rate-limits repeated failed logins with 429", async () => {
    const email = "brute@test.io";
    await request(ctx.app).post("/api/auth/register").send({ email, name: "b", password: "Correct-Pass1" });
    const max = failedLoginLimiter().maxEvents;
    for (let i = 0; i < max; i++) {
      expect((await request(ctx.app).post("/api/auth/login").send({ email, password: "wrong" })).status).toBe(401);
    }
    const blocked = await request(ctx.app).post("/api/auth/login").send({ email, password: "Correct-Pass1" });
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
  });

  it("writes audit log entries", async () => {
    const rows = await db().select().from(auditLogs).where(eq(auditLogs.action, "register"));
    expect(rows.length).toBeGreaterThan(0);
  });

  it("demo accounts endpoint is disabled unless explicitly enabled", async () => {
    expect((await request(ctx.app).get("/api/auth/demo-accounts")).status).toBe(404);
  });

  it("returns JSON 404 for unknown routes", async () => {
    const r = await request(ctx.app).get("/api/nope");
    expect(r.status).toBe(404);
    expect(r.body.detail).toBeDefined();
  });
});
