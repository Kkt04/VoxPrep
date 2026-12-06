import "./env.js";

function int(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== "" && process.env[name] !== undefined ? v : fallback;
}

export interface AppConfig {
  databaseUrl: string;
  secretKey: string;
  tokenMinutes: number;
  storageDir: string;
  maxUploadMb: number;
  port: number;
  aiServiceUrl: string;
  aiServiceToken: string;
  corsOrigins: string[];
  appEnv: string;
  enableDemoAuth: boolean;
  demoUserPassword: string;
  allowMockAsr: boolean;
  rateLimitEnabled: boolean;
  maxFailedLogins: number;
  maxRegistrationsPerHour: number;
  /** ASR for live video interviews: auto | groq_whisper | faster_whisper | browser. */
  liveAsrProvider: string;
  /** Server-side ASR used for recorded mock-interview answers when the candidate did not pick one. */
  defaultAsrProvider: string;
  /** Days consented interview audio is kept after the interview ends. */
  liveRecordingRetentionDays: number;
}

export function loadConfig(): AppConfig {
  const secretKey = process.env.SECRET_KEY ?? "";
  if (!secretKey) throw new Error("SECRET_KEY env var is required (see .env.example).");
  const databaseUrl = process.env.DATABASE_URL ?? "";
  if (!databaseUrl.startsWith("postgres")) {
    throw new Error("DATABASE_URL must be a PostgreSQL URL, e.g. postgresql://user:pass@localhost:5432/voxprep");
  }
  return {
    databaseUrl,
    secretKey,
    tokenMinutes: int("TOKEN_MINUTES", 60),
    storageDir: resolveStorage(process.env.STORAGE_DIR ?? "./storage"),
    maxUploadMb: int("MAX_UPLOAD_MB", 25),
    port: int("PORT", 4000),
    aiServiceUrl: (process.env.PYTHON_AI_SERVICE_URL ?? "http://127.0.0.1:8000").replace(/\/$/, ""),
    aiServiceToken: process.env.AI_SERVICE_TOKEN ?? "",
    corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:3000,http://127.0.0.1:3000")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    appEnv: (process.env.APP_ENV ?? "production").toLowerCase(),
    enableDemoAuth: process.env.ENABLE_DEMO_AUTH === "1",
    demoUserPassword: process.env.DEMO_USER_PASSWORD ?? "",
    allowMockAsr: process.env.ALLOW_MOCK_ASR === "1",
    rateLimitEnabled: process.env.RATE_LIMIT_ENABLED !== "0",
    maxFailedLogins: int("AUTH_MAX_FAILED_LOGINS", 8),
    maxRegistrationsPerHour: int("AUTH_MAX_REGISTRATIONS_PER_HOUR", 30),
    liveAsrProvider: (process.env.LIVE_ASR_PROVIDER ?? "auto").trim().toLowerCase() || "auto",
    defaultAsrProvider: (process.env.DEFAULT_ASR_PROVIDER ?? "groq_whisper").trim().toLowerCase(),
    liveRecordingRetentionDays: Math.max(1, int("LIVE_RECORDING_RETENTION_DAYS", 30)),
  };
}

import { isAbsolute, resolve } from "node:path";
function resolveStorage(p: string): string {
  return isAbsolute(p) ? p : resolve(process.cwd(), p);
}

export const isDev = (c: AppConfig) => ["development", "dev", "local", "test"].includes(c.appEnv);
export const demoAuthEnabled = (c: AppConfig) => isDev(c) && c.enableDemoAuth && !!c.demoUserPassword;

let cached: AppConfig | null = null;
export function config(): AppConfig {
  if (!cached) cached = loadConfig();
  return cached;
}
/** Tests override env then call this. */
export function resetConfig(): void {
  cached = null;
}
