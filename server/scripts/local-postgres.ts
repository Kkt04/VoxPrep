/**
 * Development-only: runs a real PostgreSQL 17 server from the `embedded-postgres` npm package
 * (no system install / Docker needed). Data persists in server/.pgdata. Ctrl+C to stop.
 *   LOCAL_PG_PORT (default 5433), LOCAL_PG_USER / LOCAL_PG_PASSWORD (default voxprep/voxprep), DB "voxprep".
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const port = Number(process.env.LOCAL_PG_PORT ?? 5433);
const user = process.env.LOCAL_PG_USER ?? "voxprep";
const password = process.env.LOCAL_PG_PASSWORD ?? "voxprep";
const dir = resolve(process.cwd(), ".pgdata");

const pg = new EmbeddedPostgres({ databaseDir: dir, user, password, port, persistent: true, onLog: () => {} });
const fresh = !existsSync(resolve(dir, "PG_VERSION"));
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase("voxprep");
console.log(`PostgreSQL ready: postgresql://${user}:${password}@127.0.0.1:${port}/voxprep  (data: ${dir})`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);
