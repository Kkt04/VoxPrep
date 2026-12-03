import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { config } from "../config.js";
import { HttpError } from "./http.js";

export const safeName = (name: string) =>
  basename(name || "file")
    .replace(/[^A-Za-z0-9_.-]/g, "_")
    .slice(-120) || "file";
export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Store bytes under STORAGE_DIR/<area>/<ownerId>/<prefix><uuid>_<name>; returns the absolute path. */
export function saveUpload(area: string, ownerId: number, filename: string, data: Buffer, prefix = ""): string {
  const dir = join(config().storageDir, area, String(ownerId));
  mkdirSync(dir, { recursive: true });
  const p = join(dir, `${prefix}${randomUUID().replace(/-/g, "").slice(0, 12)}_${safeName(filename)}`);
  writeFileSync(p, data);
  return p;
}

/** Only serve files located inside STORAGE_DIR (defends against tampered DB paths). */
export function assertInStorage(p: string): string {
  const root = resolve(config().storageDir) + sep;
  const full = resolve(p);
  if (!full.startsWith(root)) throw new HttpError(404, "File not found");
  return full;
}

/** Delete one stored file; ignores files that are already gone. */
export function discardFile(p: string | null | undefined) {
  if (!p) return;
  rmSync(p, { force: true });
}

export function checkSize(buf: Buffer) {
  if (buf.length === 0) throw new HttpError(422, "Empty file");
  if (buf.length > config().maxUploadMb * 1024 * 1024) {
    throw new HttpError(413, `File exceeds ${config().maxUploadMb} MB limit`);
  }
}
