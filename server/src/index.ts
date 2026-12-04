import express, { type Express } from "express";
import { createApp } from "./createApp.js";
import { config } from "./config.js";
import { connect, disconnect } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { seedDefaults } from "./db/seed.js";
import { logger } from "./lib/logger.js";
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
    logger.info({ event: "server_started", port: c.port, env: c.appEnv }, `VoxPrep API listening on http://127.0.0.1:${c.port}`);
  });
  ai()
    .health()
    .then((h) =>
      logger.info(
        { event: "ai_service_connected", url: c.aiServiceUrl, groqConfigured: h.groq_configured, asrProviders: h.asr_providers },
        "AI service reachable"
      )
    )
    .catch((e) => logger.warn({ event: "ai_service_unreachable", url: c.aiServiceUrl, err: (e as Error).message }, "AI service not reachable"));
  // Retention: delete consented interview recordings once LIVE_RECORDING_RETENTION_DAYS has passed.
  const purge = () =>
    purgeExpiredLiveRecordings()
      .then((n) => n && logger.info({ event: "retention_purge_complete", deletedCount: n }, "Purged expired interview recordings"))
      .catch((e) => logger.warn({ event: "retention_purge_failed", err: (e as Error).message }, "Retention purge failed"));
  void purge();
  const purgeTimer = setInterval(purge, 6 * 60 * 60 * 1000);
  purgeTimer.unref();
  const shutdown = (signal: string) => {
    logger.info({ event: "server_shutdown", signal }, "Shutting down VoxPrep API");
    server.close(() => disconnect().then(() => process.exit(0)));
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

if (process.env.VERCEL !== "1") {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
