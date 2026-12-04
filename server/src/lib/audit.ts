import { db, type Tx } from "../db/client.js";
import { auditLogs } from "../db/schema/index.js";
import { logger, requestContext } from "./logger.js";

export interface AuditOptions {
  role?: string;
  resourceType?: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
}

function splitResource(resource: string): { resourceType: string; resourceId: string } {
  const idx = resource.indexOf(":");
  if (idx <= 0) return { resourceType: resource.slice(0, 40), resourceId: "" };
  return {
    resourceType: resource.slice(0, idx).slice(0, 40),
    resourceId: resource.slice(idx + 1).slice(0, 64),
  };
}

/** Append to audit_logs (also the source of the dashboard activity feed). Pass `tx` to join a transaction. */
export async function audit(
  userId: number | null,
  action: string,
  resource = "",
  detail = "",
  tx?: Tx,
  opts?: AuditOptions
): Promise<void> {
  const ctx = requestContext.getStore();
  const parsed = splitResource(resource);
  const resourceType = (opts?.resourceType ?? parsed.resourceType).slice(0, 40);
  const resourceId = (opts?.resourceId ?? parsed.resourceId).slice(0, 64);
  const userRole = (opts?.role ?? (userId !== null && ctx?.userId === userId ? ctx.userRole : "") ?? "").slice(0, 20);
  const metadata: Record<string, unknown> = {
    ...(ctx?.requestId ? { request_id: ctx.requestId } : {}),
    ...(opts?.metadata ?? {}),
  };

  await (tx ?? db()).insert(auditLogs).values({
    userId,
    userRole,
    action,
    resource: resource.slice(0, 120),
    resourceType,
    resourceId,
    detail,
    metadata,
  });

  logger.info(
    {
      event: "audit_recorded",
      action,
      actorUserId: userId,
      actorRole: userRole || undefined,
      resourceType: resourceType || undefined,
      resourceId: resourceId || undefined,
    },
    `Audit: ${action}`
  );
}
