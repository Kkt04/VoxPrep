/**
 * Test harness: a fresh PostgreSQL database per test file, migrated with the real Drizzle migrations
 * and seeded with the real seed. These are integration tests against actual PostgreSQL, not mocks.
 * The Python AI service IS mocked here (FakeAi) unless a test opts into the live service explicitly.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import pg from "pg";
import request from "supertest";
import { inject } from "vitest";
import { createApp } from "../src/createApp.js";
import { resetConfig } from "../src/config.js";
import { connect, db, disconnect } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { users } from "../src/db/schema/index.js";
import { seedDefaults } from "../src/db/seed.js";
import { setAiClient, type AiClient } from "../src/services/aiClient.js";
import { FakeAi } from "./fakeAi.js";

export interface TestCtx {
  app: ReturnType<typeof createApp>;
  dbUrl: string;
  dbName: string;
  fakeAi: FakeAi;
}

export async function setupTestDb(opts: { ai?: AiClient | "live" } = {}): Promise<TestCtx> {
  const adminUrl = inject("pgAdminUrl");
  const dbName = `t_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = new pg.Client(adminUrl);
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`); // name is generated above, not user input
  await admin.end();
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  const dbUrl = u.toString();

  process.env.DATABASE_URL = dbUrl;
  process.env.SECRET_KEY = "test-secret-key-for-vitest-only";
  process.env.APP_ENV = "test";
  process.env.ENABLE_DEMO_AUTH = "0";
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), "voxprep-storage-"));
  process.env.AI_SERVICE_TOKEN = process.env.AI_SERVICE_TOKEN ?? "test-service-token";
  resetConfig();

  connect(dbUrl);
  await runMigrations(dbUrl);
  await seedDefaults();

  const fakeAi = new FakeAi();
  if (opts.ai === "live") setAiClient(null);
  else setAiClient(opts.ai ?? fakeAi);

  return { app: createApp(), dbUrl, dbName, fakeAi };
}

export async function teardownTestDb(): Promise<void> {
  await disconnect();
}

export type Headers = { Authorization: string };

let seq = 0;
/** Register + log in a user; optionally set role directly in the DB. Returns auth headers and the user id. */
export async function signup(
  app: TestCtx["app"],
  role: "candidate" | "reviewer" | "admin" = "candidate",
  email?: string
): Promise<{ h: Headers; id: number; email: string }> {
  const em = email ?? `${role}${++seq}_${Math.random().toString(36).slice(2, 6)}@test.io`;
  const reg = await request(app).post("/api/auth/register").send({ email: em, name: `${role} user`, password: "Passw0rd!x" });
  if (reg.status !== 201) throw new Error(`register failed ${reg.status} ${JSON.stringify(reg.body)}`);
  if (role !== "candidate") await db().update(users).set({ role }).where(eq(users.id, reg.body.id));
  const login = await request(app).post("/api/auth/login").send({ email: em, password: "Passw0rd!x" });
  if (login.status !== 200) throw new Error(`login failed ${login.status}`);
  return { h: { Authorization: `Bearer ${login.body.access_token}` }, id: reg.body.id, email: em };
}

/** 16 kHz mono 16-bit PCM WAV with tone bursts separated by silence (speech-like segments). */
export function makeWav(seconds = 3, sr = 16000): Buffer {
  const n = Math.floor(seconds * sr);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const on = (t > 0.2 && t < 1.2) || (t > 1.8 && t < 2.6);
    const v = on ? 0.3 * Math.sin(2 * Math.PI * 200 * t) : 0;
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
