import { db, type Tx } from "../db/client.js";
import { auditLogs } from "../db/schema/index.js";

/** Append to audit_logs (also the source of the dashboard activity feed). Pass `tx` to join a transaction. */
export async function audit(userId: number | null, action: string, resource = "", detail = "", tx?: Tx): Promise<void> {
  await (tx ?? db()).insert(auditLogs).values({ userId, action, resource: resource.slice(0, 120), detail });
}
