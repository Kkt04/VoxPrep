#!/usr/bin/env node
/**
 * Start the entire local VoxPrep AI stack:
 *   1. Embedded PostgreSQL (:5433) if nothing is already listening
 *   2. Drizzle migrations + idempotent seed
 *   3. Python FastAPI AI service (:8000)
 *   4. TypeScript Express API (:4000)
 *   5. Next.js frontend (:3000)
 * Writes logs to .dev-logs/*.log and streams prefixed output to stdout/stderr.
 */
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LOG_DIR = resolve(ROOT, ".dev-logs");
mkdirSync(LOG_DIR, { recursive: true });

const PG_PORT = Number(process.env.LOCAL_PG_PORT ?? 5433);
const AI_PORT = Number(process.env.AI_PORT ?? 8000);
const API_PORT = Number(process.env.PORT ?? 4000);

const env = {
  ...process.env,
  DATABASE_URL: process.env.DATABASE_URL || `postgresql://voxprep:voxprep@127.0.0.1:${PG_PORT}/voxprep`,
  PYTHON_AI_SERVICE_URL: process.env.PYTHON_AI_SERVICE_URL || `http://127.0.0.1:${AI_PORT}`,
  PORT: String(API_PORT),
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || `http://127.0.0.1:${API_PORT}`,
};

function isListening(port) {
  return new Promise((res) => {
    const s = net.createConnection({ host: "127.0.0.1", port });
    s.once("connect", () => {
      s.destroy();
      res(true);
    });
    s.once("error", () => res(false));
  });
}

async function waitForPort(port, label, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isListening(port)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} did not start on :${port} within ${timeoutMs / 1000}s`);
}

const children = [];
let shuttingDown = false;

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n[voxprep] Stopping all services...");
  for (const c of children) {
    try {
      c.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  }
  setTimeout(() => process.exit(0), 1000);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function startService(name, cmd, args, cwd, logFile) {
  const stream = createWriteStream(resolve(LOG_DIR, logFile), { flags: "a" });
  const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  const pipeLines = (readable, out) => {
    let buf = "";
    readable.on("data", (chunk) => {
      stream.write(chunk);
      buf += chunk.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) out.write(`[${name}] ${line}\n`);
      }
    });
  };
  pipeLines(child.stdout, process.stdout);
  pipeLines(child.stderr, process.stderr);
  child.on("exit", (code) => {
    stream.end();
    if (!shuttingDown) {
      console.error(`[voxprep] ${name} exited with code ${code ?? 0}`);
      shutdown();
    }
  });
  return child;
}

async function main() {
  if (await isListening(PG_PORT)) {
    console.log(`[postgres] Already listening on :${PG_PORT}`);
  } else {
    console.log(`[postgres] Starting embedded PostgreSQL on :${PG_PORT}...`);
    startService("postgres", "npx", ["tsx", "scripts/local-postgres.ts"], resolve(ROOT, "server"), "postgres.log");
    await waitForPort(PG_PORT, "PostgreSQL");
  }

  console.log("[drizzle] Applying migrations and seeding defaults...");
  const mig = spawnSync("npm", ["run", "db:migrate"], { cwd: resolve(ROOT, "server"), env, stdio: "inherit" });
  if (mig.status !== 0) process.exit(mig.status ?? 1);
  const seed = spawnSync("npm", ["run", "db:seed"], { cwd: resolve(ROOT, "server"), env, stdio: "inherit" });
  if (seed.status !== 0) process.exit(seed.status ?? 1);

  const venvPy = resolve(ROOT, "ai-service/.venv/bin/python");
  const py = existsSync(venvPy) ? venvPy : "python3";

  console.log(`[ai] Starting FastAPI AI service on :${AI_PORT}...`);
  startService("ai", py, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(AI_PORT)], resolve(ROOT, "ai-service"), "ai-service.log");
  await waitForPort(AI_PORT, "AI Service");

  console.log(`[server] Starting Express + Drizzle API on :${API_PORT}...`);
  startService("server", "npm", ["run", "dev"], resolve(ROOT, "server"), "server.log");
  await waitForPort(API_PORT, "TypeScript API");

  console.log("[frontend] Starting Next.js 15 app on :3000...");
  startService("frontend", "npm", ["run", "dev"], resolve(ROOT, "frontend"), "frontend.log");
  await waitForPort(3000, "Frontend");

  console.log("\n[voxprep] All services ready:");
  console.log("  Frontend:   http://localhost:3000");
  console.log(`  API:        http://127.0.0.1:${API_PORT}/health`);
  console.log(`  AI Service: http://127.0.0.1:${AI_PORT}/health`);
  console.log(`  Logs dir:   ${LOG_DIR}\n`);
}

main().catch((err) => {
  console.error(err);
  shutdown();
  process.exit(1);
});
