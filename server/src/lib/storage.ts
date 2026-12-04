import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { del, get, put } from "@vercel/blob";
import type { NextFunction, Response } from "express";
import { config } from "../config.js";
import { HttpError } from "./http.js";

const BLOB_PREFIX = "blob:";

export const safeName = (name: string) =>
  basename(name || "file")
    .replace(/[^A-Za-z0-9_.-]/g, "_")
    .slice(-120) || "file";
export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export const isBlobPath = (p: string | null | undefined): p is string => Boolean(p && p.startsWith(BLOB_PREFIX));
const blobPathname = (p: string) => p.slice(BLOB_PREFIX.length);
const useBlobStorage = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

/** Store bytes in Vercel Blob (private) when configured, else under STORAGE_DIR; returns a storage reference. */
export async function saveUpload(area: string, ownerId: number, filename: string, data: Buffer, prefix = ""): Promise<string> {
  const leaf = `${prefix}${randomUUID().replace(/-/g, "").slice(0, 12)}_${safeName(filename)}`;
  if (useBlobStorage()) {
    const pathname = `${area}/${ownerId}/${leaf}`;
    const blob = await put(pathname, data, { access: "private", addRandomSuffix: false });
    return `${BLOB_PREFIX}${blob.pathname}`;
  }
  const dir = join(config().storageDir, area, String(ownerId));
  mkdirSync(dir, { recursive: true });
  const p = join(dir, leaf);
  writeFileSync(p, data);
  return p;
}

/** Only serve local files located inside STORAGE_DIR (defends against tampered DB paths). */
export function assertInStorage(p: string): string {
  const root = resolve(config().storageDir) + sep;
  const full = resolve(p);
  if (!full.startsWith(root)) throw new HttpError(404, "File not found");
  return full;
}

/** Synchronous existence check for stored references (Blob paths are assumed present while referenced in DB). */
export function hasStoredFile(p: string | null | undefined): boolean {
  if (!p) return false;
  if (isBlobPath(p)) return true;
  try {
    return existsSync(assertInStorage(p));
  } catch {
    return false;
  }
}

/** Read bytes for an internal consumer (AI service waveform/ASR or inline text preview). */
export async function readStoredBytes(p: string): Promise<{ buf: Buffer; filename: string } | null> {
  if (isBlobPath(p)) {
    const result = await get(blobPathname(p), { access: "private" }).catch(() => null);
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const buf = Buffer.from(await new Response(result.stream).arrayBuffer());
    return { buf, filename: basename(blobPathname(p)) };
  }
  const full = assertInStorage(p);
  if (!existsSync(full)) return null;
  return { buf: await readFile(full), filename: basename(full) };
}

/** Stream or send a stored file to an Express response with 404 handling for missing files. */
export async function sendStoredFile(
  res: Response,
  next: NextFunction,
  p: string,
  opts: { contentType?: string; downloadName?: string; notFoundMessage?: string } = {}
): Promise<void> {
  const missingMsg = opts.notFoundMessage ?? "File not found";
  if (isBlobPath(p)) {
    const result = await get(blobPathname(p), { access: "private" }).catch(() => null);
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new HttpError(404, missingMsg);
    }
    if (opts.contentType) res.type(opts.contentType);
    if (opts.downloadName) {
      res.setHeader("Content-Disposition", `attachment; filename="${opts.downloadName.replace(/[^\w.\- ]+/g, "_")}"`);
    }
    await new Promise<void>((resolveStream, rejectStream) => {
      const nodeStream = Readable.fromWeb(result.stream as unknown as import("node:stream/web").ReadableStream);
      nodeStream.on("error", rejectStream);
      res.on("finish", resolveStream);
      res.on("close", resolveStream);
      nodeStream.pipe(res);
    });
    return;
  }

  const full = assertInStorage(p);
  if (!existsSync(full)) throw new HttpError(404, missingMsg);
  if (opts.downloadName) {
    await new Promise<void>((resolveSend, rejectSend) =>
      res.download(full, opts.downloadName!, { dotfiles: "allow" }, (err) => (err ? rejectSend(err) : resolveSend()))
    );
    return;
  }
  await new Promise<void>((resolveSend, rejectSend) =>
    res.sendFile(
      full,
      { dotfiles: "allow", ...(opts.contentType ? { headers: { "Content-Type": opts.contentType } } : {}) },
      (err) => {
        if (err && !res.headersSent) next(err);
        if (err) rejectSend(err);
        else resolveSend();
      }
    )
  );
}

/** Delete one stored file (local disk or Vercel Blob); ignores files that are already gone. */
export async function discardFile(p: string | null | undefined): Promise<void> {
  if (!p) return;
  if (isBlobPath(p)) {
    await del(blobPathname(p)).catch(() => {});
    return;
  }
  rmSync(p, { force: true });
}

export function checkSize(buf: Buffer) {
  if (buf.length === 0) throw new HttpError(422, "Empty file");
  if (buf.length > config().maxUploadMb * 1024 * 1024) {
    throw new HttpError(413, `File exceeds ${config().maxUploadMb} MB limit`);
  }
}
