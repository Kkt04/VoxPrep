/**
 * One-off migration of the legacy SQLite database (Python/SQLAlchemy era) into PostgreSQL via Drizzle.
 *
 *   npm run db:import-sqlite -- ../backend/voxprep.db            # dry run: reads + converts, prints counts, writes nothing
 *   npm run db:import-sqlite -- ../backend/voxprep.db --apply    # imports in ONE transaction (all-or-nothing)
 *
 * - Target must already be migrated (`npm run db:migrate`) and contain no users (refuses otherwise).
 * - Reference tables (question_bank, prompt_versions, app_settings) are replaced by the legacy rows, which
 *   already contain the seeded defaults plus anything users created.
 * - Original primary keys are preserved; identity sequences are advanced past the max id afterwards.
 * - Stored files (resumes, recordings, dataset audio) are copied into STORAGE_DIR and paths rewritten.
 * - Columns that did not exist in SQLite (token_version, updated_at, ...) take their Drizzle defaults.
 * Recovery: the import is a single transaction; on any error nothing is written. To redo, drop/recreate the
 * database, run `npm run db:migrate`, and run this script again. The SQLite file is opened read-only.
 */
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import Database from "better-sqlite3";
import { getTableColumns, getTableName, sql, type Table } from "drizzle-orm";
import { config } from "../src/config.js";
import { connect, db, disconnect } from "../src/db/client.js";
import * as s from "../src/db/schema/index.js";

/** Insert order respects foreign keys. */
const TABLES: Table[] = [
  s.users,
  s.auditLogs,
  s.appSettings,
  s.candidateProfiles,
  s.resumeDocuments,
  s.resumeClaims,
  s.jobDescriptions,
  s.questionBank,
  s.readinessAssessments,
  s.readinessProfiles,
  s.preparationPlans,
  s.preparationTasks,
  s.interviewSessions,
  s.interviewTurns,
  s.interviewBookmarks,
  s.interviewNotes,
  s.datasets,
  s.datasetSamples,
  s.models,
  s.modelVersions,
  s.experiments,
  s.experimentResults,
  s.annotations,
  s.regressionReports,
  s.qaAssignments,
  s.promptVersions,
  s.interviewerQaTests,
  s.blindEvaluations,
];
const REFERENCE_TABLES = new Set(["question_bank", "prompt_versions", "app_settings"]);
const FILE_COLUMNS: Record<string, string> = {
  resume_documents: "storage_path",
  interview_turns: "audio_path",
  dataset_samples: "path",
};

function convert(value: unknown, columnType: string): unknown {
  if (value === null || value === undefined) return value;
  switch (columnType) {
    case "PgJsonb":
    case "PgJson":
      return typeof value === "string" ? JSON.parse(value) : value;
    case "PgBoolean":
      return value === 1 || value === true || value === "1";
    case "PgTimestamp": {
      const str = String(value);
      // SQLAlchemy wrote naive UTC strings ("2026-12-03 11:34:30.522192") or ISO with offset.
      const hasTz = /([zZ]|[+-]\d\d:?\d\d)$/.test(str);
      return new Date(hasTz ? str.replace(" ", "T") : `${str.replace(" ", "T")}Z`);
    }
    case "PgInteger":
    case "PgDoublePrecision":
      return typeof value === "string" ? Number(value) : value;
    default:
      return value;
  }
}

async function main() {
  const [sqlitePath, ...flags] = process.argv.slice(2);
  const apply = flags.includes("--apply");
  if (!sqlitePath || !existsSync(sqlitePath)) throw new Error("Usage: import-sqlite <path/to/voxprep.db> [--apply]");
  const legacyRoot = dirname(resolve(sqlitePath)); // old relative paths ("./storage/...") were relative to backend/
  const sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true });
  const c = config();
  connect(c.databaseUrl);

  const [{ n }] = (await db().execute(sql`select count(*)::int as n from users`)).rows as Array<{ n: number }>;
  if (n > 0) throw new Error(`Target database already has ${n} users; refusing to import (use a fresh database).`);

  const plan: Array<{ table: Table; name: string; rows: Record<string, unknown>[]; skippedCols: string[] }> = [];
  const filesToCopy: Array<{ from: string; to: string }> = [];

  for (const table of TABLES) {
    const name = getTableName(table);
    const exists = sqlite.prepare("select name from sqlite_master where type='table' and name=?").get(name);
    if (!exists) {
      plan.push({ table, name, rows: [], skippedCols: [] });
      continue;
    }
    const legacyCols = new Set((sqlite.prepare(`pragma table_info(${name})`).all() as Array<{ name: string }>).map((r) => r.name));
    const cols = Object.entries(getTableColumns(table));
    const raw = sqlite.prepare(`select * from ${name} order by id`).all() as Record<string, unknown>[];
    const rows = raw.map((r) => {
      const out: Record<string, unknown> = {};
      for (const [prop, col] of cols) {
        if (!legacyCols.has(col.name)) continue; // new column → Drizzle default
        let v = convert(r[col.name], col.columnType);
        if (FILE_COLUMNS[name] === col.name && typeof v === "string" && v) {
          const src = isAbsolute(v) ? v : resolve(legacyRoot, v);
          const rel = relative(resolve(legacyRoot, "storage"), src);
          const dest = rel.startsWith("..") ? join(c.storageDir, "imported", name, String(r.id)) : join(c.storageDir, rel);
          if (existsSync(src)) filesToCopy.push({ from: src, to: dest });
          else console.warn(`  ! missing file for ${name}#${r.id}: ${src}`);
          v = dest;
        }
        out[prop] = v;
      }
      return out;
    });
    const skippedCols = [...legacyCols].filter((lc) => !cols.some(([, col]) => col.name === lc));
    plan.push({ table, name, rows, skippedCols });
  }

  console.log(`Legacy SQLite: ${sqlitePath}\nTarget: ${c.databaseUrl.replace(/:[^:@/]+@/, ":***@")}\n`);
  for (const p of plan) {
    console.log(`  ${p.name.padEnd(24)} ${String(p.rows.length).padStart(5)} rows${p.skippedCols.length ? `  (legacy-only cols ignored: ${p.skippedCols.join(",")})` : ""}`);
  }
  console.log(`  files to copy: ${filesToCopy.length}`);
  if (!apply) {
    console.log("\nDry run only. Re-run with --apply to import.");
    return;
  }

  await db().transaction(async (tx) => {
    for (const p of plan) {
      if (REFERENCE_TABLES.has(p.name) && p.rows.length) await tx.delete(p.table);
      for (let i = 0; i < p.rows.length; i += 200) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await tx.insert(p.table as any).values(p.rows.slice(i, i + 200) as any);
      }
    }
    for (const p of plan) {
      // Table names come from the fixed list above (not user input).
      await tx.execute(
        sql.raw(
          `select setval(pg_get_serial_sequence('"${p.name}"', 'id'), coalesce((select max(id) from "${p.name}"), 1), (select max(id) from "${p.name}") is not null)`
        )
      );
    }
  });
  for (const f of filesToCopy) {
    mkdirSync(dirname(f.to), { recursive: true });
    copyFileSync(f.from, f.to);
  }

  // Verify counts match.
  let ok = true;
  for (const p of plan) {
    const res = await db().execute(sql.raw(`select count(*)::int as n from "${p.name}"`));
    const got = (res.rows[0] as { n: number }).n;
    if (!REFERENCE_TABLES.has(p.name) && got !== p.rows.length) {
      ok = false;
      console.error(`  count mismatch ${p.name}: sqlite=${p.rows.length} postgres=${got}`);
    }
  }
  console.log(ok ? "\nImport complete; row counts verified." : "\nImport finished WITH COUNT MISMATCHES (see above).");
  if (!ok) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(disconnect);
