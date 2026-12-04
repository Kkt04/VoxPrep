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
import { appSettings, candidateProfiles, interviewSessions, interviewTurns, promptVersions, questionBank, reviewerAssignments, users } from "./schema/index.js";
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
  const ids: Record<string, number> = {};
  for (const a of DEMO_ACCOUNTS) {
    await db().transaction(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({ email: a.email, name: a.name, role: a.role, passwordHash: hash, isActive: true })
        .onConflictDoUpdate({ target: users.email, set: { role: a.role, isActive: true, passwordHash: hash } })
        .returning();
      ids[a.role] = u.id;
      await tx.insert(candidateProfiles).values({ userId: u.id }).onConflictDoNothing({ target: candidateProfiles.userId });
    });
    out.push(a.email);
  }

  const candId = ids.candidate;
  const revId = ids.reviewer;
  const adminId = ids.admin;
  if (candId && revId) {
    await db().transaction(async (tx) => {
      await tx
        .insert(reviewerAssignments)
        .values({ reviewerId: revId, candidateId: candId, assignedBy: adminId ?? null })
        .onConflictDoNothing({ target: [reviewerAssignments.reviewerId, reviewerAssignments.candidateId] });
      const [prof] = await tx.select().from(candidateProfiles).where(eq(candidateProfiles.userId, candId)).limit(1);
      if (prof && !prof.targetRole) {
        await tx
          .update(candidateProfiles)
          .set({
            headline: "Backend Engineer (Demo Account)",
            targetRole: "Backend Developer",
            experienceLevel: "intermediate",
            yearsExperience: 3,
            skills: ["TypeScript", "PostgreSQL", "Node.js", "Python", "REST APIs"],
            preferredTopics: ["databases", "system design", "APIs"],
            goals: "Prepare for senior backend architecture and SQL performance interviews",
          })
          .where(eq(candidateProfiles.id, prof.id));
      }
      const [existingSession] = await tx
        .select({ id: interviewSessions.id })
        .from(interviewSessions)
        .where(eq(interviewSessions.userId, candId))
        .limit(1);
      if (!existingSession) {
        const now = new Date();
        const [session] = await tx
          .insert(interviewSessions)
          .values({
            userId: candId,
            title: "Demo: Backend Technical Round",
            targetRole: "Backend Developer",
            modes: [{ mode: "technical", count: 1, duration_minutes: 10 }],
            difficulty: "intermediate",
            status: "completed",
            durationS: 145,
            technicalScore: 78,
            communicationScore: 82,
            overallScore: 80,
            skillScores: { databases: 80 },
            reportSummary: "Development-only sample session demonstrating Drizzle-persisted evaluation and rubric scores.",
            strengths: ["Explained B-tree lookup vs write amplification trade-offs clearly."],
            improvements: ["Discuss composite index column ordering and selectivity."],
            recommendedTopics: ["Indexing", "Query plans"],
            evaluationMode: "deterministic",
            completedAt: now,
          })
          .returning();
        await tx.insert(interviewTurns).values({
          sessionId: session.id,
          turnIndex: 1,
          interviewMode: "technical",
          questionText: "What is a database index, and what trade-offs does adding one introduce?",
          topic: "Databases",
          difficulty: "intermediate",
          groundedIn: "Demo seed data (development only)",
          expectedConcepts: ["B-tree lookup", "write overhead", "storage cost"],
          answerText: "An index uses a B-tree structure to speed up reads, at the cost of extra disk space and slower writes.",
          technicalScore: 78,
          communicationScore: 82,
          overallScore: 80,
          rubricScores: { technical_accuracy: 8, completeness: 7, depth: 8, clarity: 8 },
          correctConcepts: ["B-tree lookup", "write overhead", "storage cost"],
          missingConcepts: [],
          feedback: "Solid foundational explanation of read/write trade-offs.",
          evaluationMode: "deterministic",
          answeredAt: now,
        });
      }
    });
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

if (typeof import.meta?.url === "string" && import.meta.url && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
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
