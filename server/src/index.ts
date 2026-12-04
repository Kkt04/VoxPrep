import { createApp } from "./app.js";
import { config } from "./config.js";
import { connect, disconnect } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { seedDefaults } from "./db/seed.js";
import { ai } from "./services/aiClient.js";
import { purgeExpiredLiveRecordings } from "./services/liveInterview.js";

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

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
