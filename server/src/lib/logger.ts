import { AsyncLocalStorage } from "node:async_hooks";
import pino from "pino";

export interface LogContext {
  requestId?: string;
  userId?: number | null;
  userRole?: string;
}

export const requestContext = new AsyncLocalStorage<LogContext>();

function resolveLevel(): string {
  const explicit = (process.env.LOG_LEVEL ?? "").trim().toLowerCase();
  if (["debug", "info", "warn", "error", "silent"].includes(explicit)) return explicit;
  const env = (process.env.APP_ENV ?? process.env.NODE_ENV ?? "development").toLowerCase();
  if (env === "test" || process.env.VITEST === "true") return "warn";
  if (["development", "dev", "local"].includes(env)) return "debug";
  return "info";
}

export const logger = pino({
  level: resolveLevel(),
  base: { service: "voxprep-server" },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level: (label) => ({ level: label.toUpperCase() }),
  },
  redact: {
    paths: [
      "password",
      "passwordHash",
      "password_hash",
      "token",
      "access_token",
      "secret",
      "secretKey",
      "aiServiceToken",
      "apiKey",
      "api_key",
      "authorization",
      "cookie",
      "req.headers.authorization",
      "req.headers.cookie",
      "headers.authorization",
      "headers.cookie",
      "*.password",
      "*.passwordHash",
      "*.password_hash",
      "*.token",
      "*.access_token",
      "*.secret",
      "*.apiKey",
      "*.api_key",
      "*.authorization",
      "*.cookie",
    ],
    censor: "[REDACTED]",
  },
  mixin() {
    const ctx = requestContext.getStore();
    if (!ctx) return {};
    const out: Record<string, unknown> = {};
    if (ctx.requestId) out.requestId = ctx.requestId;
    if (ctx.userId != null) out.userId = ctx.userId;
    if (ctx.userRole) out.userRole = ctx.userRole;
    return out;
  },
});

export function getRequestId(): string | undefined {
  return requestContext.getStore()?.requestId;
}

export function setRequestUser(userId: number, userRole: string): void {
  const store = requestContext.getStore();
  if (store) {
    store.userId = userId;
    store.userRole = userRole;
  }
}
