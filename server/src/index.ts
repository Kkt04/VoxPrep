import { createApp } from "./app.js";
import { config } from "./config.js";
import { connect, disconnect } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { seedDefaults } from "./db/seed.js";
import { ai } from "./services/aiClient.js";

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
  const shutdown = () => server.close(() => disconnect().then(() => process.exit(0)));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
