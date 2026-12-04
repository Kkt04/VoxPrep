import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { logger } from "../lib/logger.js";
import * as schema from "./schema/index.js";

export type DB = NodePgDatabase<typeof schema>;
/** Either the root db or a transaction handle; services accept both. */
export type Tx = DB | Parameters<Parameters<DB["transaction"]>[0]>[0];

let pool: pg.Pool | null = null;
let instance: DB | null = null;

export function connect(databaseUrl: string): DB {
  if (instance) return instance;
  const max = Number(process.env.PG_POOL_MAX ?? (process.env.VERCEL === "1" ? 5 : 10));
  const ssl = process.env.PG_SSL_NO_VERIFY === "1" ? { rejectUnauthorized: false } : undefined;
  pool = new pg.Pool({ connectionString: databaseUrl, max, ...(ssl ? { ssl } : {}) });
  pool.on("error", (err) => {
    logger.error({ event: "db_pool_error", err }, "PostgreSQL idle client error");
  });
  instance = drizzle(pool, { schema });
  logger.info({ event: "db_connected", poolMax: max }, "PostgreSQL pool initialized");
  return instance;
}

export function db(): DB {
  if (!instance) throw new Error("Database not connected. Call connect() first.");
  return instance;
}

export async function disconnect(): Promise<void> {
  await pool?.end();
  pool = null;
  instance = null;
  logger.info({ event: "db_disconnected" }, "PostgreSQL pool closed");
}

export { schema };
