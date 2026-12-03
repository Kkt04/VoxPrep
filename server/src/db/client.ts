import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index.js";

export type DB = NodePgDatabase<typeof schema>;
/** Either the root db or a transaction handle; services accept both. */
export type Tx = DB | Parameters<Parameters<DB["transaction"]>[0]>[0];

let pool: pg.Pool | null = null;
let instance: DB | null = null;

export function connect(databaseUrl: string): DB {
  if (instance) return instance;
  pool = new pg.Pool({ connectionString: databaseUrl, max: Number(process.env.PG_POOL_MAX ?? 10) });
  instance = drizzle(pool, { schema });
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
}

export { schema };
