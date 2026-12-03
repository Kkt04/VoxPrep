/**
 * Starts ONE real PostgreSQL 17 server (embedded-postgres) for the whole test run.
 * Each test file then creates its own database on it (see helpers.ts), so files are isolated.
 * Set TEST_DATABASE_ADMIN_URL to use an existing PostgreSQL instead (e.g. in CI with a postgres service).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import type { TestProject } from "vitest/node";

let pg: EmbeddedPostgres | null = null;
let dir = "";

export default async function setup(project: TestProject) {
  let adminUrl = process.env.TEST_DATABASE_ADMIN_URL ?? "";
  if (!adminUrl) {
    dir = mkdtempSync(join(tmpdir(), "voxprep-pgtest-"));
    const port = 55000 + Math.floor(Math.random() * 4000);
    pg = new EmbeddedPostgres({ databaseDir: dir, user: "postgres", password: "postgres", port, persistent: false, onLog: () => {} });
    await pg.initialise();
    await pg.start();
    adminUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`;
  }
  project.provide("pgAdminUrl", adminUrl);
  return async () => {
    if (pg) await pg.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    pgAdminUrl: string;
  }
}
