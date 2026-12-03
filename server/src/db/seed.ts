/**
 * Idempotent seed: starter question bank (only when empty), default prompt versions, app settings,
 * and dev-only demo accounts. Safe to run repeatedly: `npm run db:seed`.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import { config, demoAuthEnabled } from "../config.js";
import { hashPassword } from "../lib/security.js";
import { connect, db, disconnect } from "./client.js";
import { appSettings, candidateProfiles, promptVersions, questionBank, users } from "./schema/index.js";
import { DEFAULT_PROMPTS, DEFAULT_SETTINGS, DEMO_ACCOUNTS, STARTER_QUESTIONS } from "./seedData.js";

export { DEMO_ACCOUNTS };

export async function seedDefaults(): Promise<void> {
  await db().transaction(async (tx) => {
    const [anyQ] = await tx.select({ id: questionBank.id }).from(questionBank).limit(1);
    if (!anyQ) {
      await tx.insert(questionBank).values(
        STARTER_QUESTIONS.map((q) => ({
          topic: q.topic,
          difficulty: q.difficulty,
          category: q.category,
          questionText: q.question_text,
          expectedPoints: [...q.expected_points],
          tags: [...q.tags],
          source: "system",
        }))
      );
    }
    for (const p of DEFAULT_PROMPTS) {
      await tx
        .insert(promptVersions)
        .values({ name: p.name, version: p.version, systemPrompt: p.system_prompt, isActive: true })
        .onConflictDoNothing({ target: [promptVersions.name, promptVersions.version] });
    }
    for (const s of DEFAULT_SETTINGS) {
      await tx
        .insert(appSettings)
        .values({ key: s.key, value: s.value as Record<string, unknown>, description: s.description })
        .onConflictDoNothing({ target: appSettings.key });
    }
  });
  await seedDemoUsers();
}

/** Dev only (APP_ENV non-production + ENABLE_DEMO_AUTH=1 + DEMO_USER_PASSWORD). */
export async function seedDemoUsers(): Promise<string[]> {
  const c = config();
  if (!demoAuthEnabled(c)) return [];
  const hash = hashPassword(c.demoUserPassword);
  const out: string[] = [];
  for (const a of DEMO_ACCOUNTS) {
    await db().transaction(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({ email: a.email, name: a.name, role: a.role, passwordHash: hash, isActive: true })
        .onConflictDoUpdate({ target: users.email, set: { role: a.role, isActive: true, passwordHash: hash } })
        .returning();
      await tx.insert(candidateProfiles).values({ userId: u.id }).onConflictDoNothing({ target: candidateProfiles.userId });
    });
    out.push(a.email);
  }
  return out;
}

/** Create or promote an admin account (replacement for scripts/seed_admin.py). */
export async function ensureAdmin(email: string, password: string): Promise<void> {
  const e = email.toLowerCase();
  const [existing] = await db().select().from(users).where(eq(users.email, e)).limit(1);
  if (existing) {
    await db().update(users).set({ role: "admin" }).where(and(eq(users.id, existing.id)));
    return;
  }
  await db().transaction(async (tx) => {
    const [u] = await tx.insert(users).values({ email: e, name: "Admin", passwordHash: hashPassword(password), role: "admin" }).returning();
    await tx.insert(candidateProfiles).values({ userId: u.id });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  connect(config().databaseUrl);
  const [, , cmd, email, password] = process.argv;
  const job = cmd === "admin" && email && password ? ensureAdmin(email, password) : seedDefaults();
  job
    .then(() => console.log(cmd === "admin" ? `admin ready: ${email}` : "seed complete"))
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(disconnect);
}
