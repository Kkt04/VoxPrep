/**
 * Inspect local PostgreSQL connection status, applied Drizzle migrations, and row counts per table.
 * Usage (from server/): npm run db:status
 */
import "../src/config.js";
import { sql } from "drizzle-orm";
import pg from "pg";
import { config } from "../src/config.js";
import { connect, db, disconnect } from "../src/db/client.js";

async function main() {
  const c = config();
  const u = new URL(c.databaseUrl);
  console.log(`Target PostgreSQL: ${u.hostname}:${u.port || 5432}${u.pathname}`);

  const client = new pg.Client({ connectionString: c.databaseUrl });
  await client.connect();
  const ver = await client.query<{ version: string }>("SELECT version()");
  console.log(`Connected: ${ver.rows[0]?.version?.split(",")[0] ?? "ok"}`);

  const migs = await client
    .query<{ id: number; hash: string; created_at: string }>(
      "SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id"
    )
    .catch(() => ({ rows: [] }));
  console.log(`\nApplied Drizzle migrations (${migs.rows.length}):`);
  for (const m of migs.rows) {
    console.log(`  #${m.id}  ${m.hash.slice(0, 12)}  created_at=${m.created_at}`);
  }
  await client.end();

  connect(c.databaseUrl);
  const tablesRes = await db().execute<{ tablename: string }>(
    sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
  );
  console.log(`\nPublic tables (${tablesRes.rows.length}):`);
  for (const row of tablesRes.rows) {
    const cnt = await db().execute<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM "${row.tablename}"`));
    console.log(`  ${row.tablename.padEnd(28)} ${cnt.rows[0]?.n ?? 0}`);
  }
}

main()
  .catch((e) => {
    console.error("Database inspection failed:", (e as Error).message);
    process.exitCode = 1;
  })
  .finally(disconnect);
