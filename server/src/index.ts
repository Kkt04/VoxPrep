import express, { type Express } from "express";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { connect, disconnect } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { seedDefaults } from "./db/seed.js";
import { ai } from "./services/aiClient.js";
import { purgeExpiredLiveRecordings } from "./services/liveInterview.js";

let readyAppPromise: Promise<Express> | null = null;

async function initServerlessApp(): Promise<Express> {
  const c = config();
  connect(c.databaseUrl);
  if (process.env.MIGRATE_ON_START === "1") await runMigrations(c.databaseUrl);
  await seedDefaults();
  return createApp();
}

function getReadyApp(): Promise<Express> {
  if (!readyAppPromise) {
    readyAppPromise = initServerlessApp().catch((err) => {
      readyAppPromise = null;
      throw err;
    });
  }
  return readyAppPromise;
}

const serverlessApp = express();
serverlessApp.use(async (req, res, next) => {
  if (!process.env.DATABASE_URL) {
    if (req.path === "/health") {
      return res.json({
        status: "degraded",
        database: "unconfigured",
        ai_service_configured: Boolean(process.env.PYTHON_AI_SERVICE_URL),
      });
    }
    return res.status(503).json({
      detail:
        "PostgreSQL database is not configured. Add DATABASE_URL (e.g. Neon Postgres from Vercel Marketplace) in Vercel Project Settings and redeploy.",
    });
  }
  try {
    const app = await getReadyApp();
    return app(req, res, next);
  } catch (err) {
    return next(err);
  }
});

export default serverlessApp;

async function main() {
  const c = config();
  connect(c.databaseUrl);
  if (process.env.MIGRATE_ON_START === "1") await runMigrations(c.databaseUrl);
  await seedDefaults();
  const server = createApp().listen(c.port, () => {
    console.log(`VoxPrep API listening on http://127.0.0.1:${c.port} (env=${c.appEnv})`);
  });
  ai()
    .health()
    .then((h) => console.log(`AI service ok at ${c.aiServiceUrl}: groq=${h.groq_configured} asr=${JSON.stringify(h.asr_providers)}`))
    .catch((e) => console.warn(`AI service not reachable at ${c.aiServiceUrl}: ${(e as Error).message}`));
  // Retention: delete consented interview recordings once LIVE_RECORDING_RETENTION_DAYS has passed.
  const purge = () =>
    purgeExpiredLiveRecordings()
      .then((n) => n && console.log(`Retention: deleted ${n} expired interview recording(s)`))
      .catch((e) => console.warn(`Retention purge failed: ${(e as Error).message}`));
  void purge();
  const purgeTimer = setInterval(purge, 6 * 60 * 60 * 1000);
  purgeTimer.unref();
  const shutdown = () => server.close(() => disconnect().then(() => process.exit(0)));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (process.env.VERCEL !== "1") {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
