/**
 * Safe local development database reset. Refuses to run when APP_ENV=production.
 * Usage (from server/): npm run db:reset
 */
import "../src/config.js";
import pg from "pg";
import { config } from "../src/config.js";
import { disconnect } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { seedDefaults } from "../src/db/seed.js";

async function main() {
  const c = config();
  if (c.appEnv === "production") {
    throw new Error("Refusing to reset database when APP_ENV=production.");
  }
  const u = new URL(c.databaseUrl);
  if (!["127.0.0.1", "localhost", "::1"].includes(u.hostname) && process.env.ALLOW_REMOTE_DB_RESET !== "1") {
    throw new Error(`Refusing to reset non-local database (${u.hostname}). Set ALLOW_REMOTE_DB_RESET=1 to override.`);
  }

  const client = new pg.Client({ connectionString: c.databaseUrl });
  await client.connect();
  await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS drizzle CASCADE;");
  await client.end();

  await runMigrations(c.databaseUrl);
  await seedDefaults();
  console.log("Local development database reset, migrated, and seeded.");
}

main()
  .catch((e) => {
    console.error("Database reset aborted:", (e as Error).message);
    process.exitCode = 1;
  })
  .finally(disconnect);
