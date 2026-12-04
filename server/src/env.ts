/** Loads the repo-root .env (and server/.env) without overriding real environment variables. */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const here = typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url));
for (const p of [resolve(here, "../.env"), resolve(here, "../../.env")]) {
  if (existsSync(p)) dotenv.config({ path: p, override: false, quiet: true });
}
