/** ASR / dataset helpers shared by the ML Lab routes (ported from backend/app/api/routes.py). */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { config } from "../config.js";
import { HttpError } from "../lib/http.js";
import { assertInStorage } from "../lib/storage.js";
import { ai, type AsrResult, type Json } from "./aiClient.js";

export const ALLOWED_EXT = new Set([".wav", ".flac", ".mp3"]);
/** Same registry the Python adapters exposed (REGISTRY keys), sorted like Python's sorted(REGISTRY). */
export const ASR_PROVIDERS = ["faster_whisper", "mock", "vosk"] as const;
export const LABELS = [
  "silence",
  "clipping",
  "background_noise",
  "distortion",
  "asr_error",
  "missing_speech",
  "repeated_speech",
  "unnatural_pause",
  "audio_dropout",
  "language_mismatch",
] as const;

/** Python-style list repr: ['a', 'b'] (keeps error messages identical to the FastAPI backend). */
export const pyList = (xs: readonly string[]) => `[${xs.map((x) => `'${x}'`).join(", ")}]`;
/** Python float repr for whole numbers (3 -> "3.0"). */
export const pyFloat = (x: number | null | undefined) =>
  x === null || x === undefined ? "" : Number.isInteger(x) ? `${x}.0` : String(x);

/** Raised before calling the AI service; names mirror the Python exceptions so stored error text matches. */
export class AsrGateError extends Error {
  constructor(
    public pyName: "ValueError" | "PermissionError",
    message: string
  ) {
    super(message);
  }
}

/** Python's f"{type(ex).__name__}: {ex}" equivalent for stored failure reasons. */
export function errText(e: unknown): string {
  if (e instanceof AsrGateError) return `${e.pyName}: ${e.message}`;
  if (e instanceof HttpError) return `AiServiceError(${e.status}): ${e.message}`;
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

/** Provider gate (unknown provider, mock only with ALLOW_MOCK_ASR=1) followed by the stateless AI-service call. */
export async function transcribeWith(
  audio: Buffer,
  filename: string,
  provider: string,
  cfg: Json,
  language?: string | null
): Promise<AsrResult> {
  if (!(ASR_PROVIDERS as readonly string[]).includes(provider)) {
    throw new AsrGateError("ValueError", `Unknown ASR provider '${provider}'`);
  }
  if (provider === "mock" && !config().allowMockAsr) {
    throw new AsrGateError("PermissionError", "Mock ASR is disabled (set ALLOW_MOCK_ASR=1 for tests/demo only)");
  }
  return ai().transcribe(audio, filename, provider, cfg ?? {}, language || null);
}

/** Read a stored sample's bytes (only from inside STORAGE_DIR). The basename keeps the stored "<uuid>_<name>" form. */
export async function readStoredAudio(path: string): Promise<{ buf: Buffer; filename: string }> {
  const full = assertInStorage(path);
  try {
    return { buf: await readFile(full), filename: basename(full) };
  } catch {
    throw new HttpError(404, "File not found");
  }
}

export interface ResultLike {
  failed: boolean;
  wer: number | null;
  cer: number | null;
  latencyMs: number | null;
}

/** Per-model aggregate exactly like Python `_agg`. */
export function agg(rows: ResultLike[]) {
  const ok = rows.filter((r) => !r.failed && r.wer !== null);
  const lat = rows.filter((r) => r.latencyMs !== null);
  return {
    n: rows.length,
    failures: rows.filter((r) => r.failed).length,
    mean_wer: ok.length ? ok.reduce((s, r) => s + (r.wer as number), 0) / ok.length : null,
    mean_cer: ok.length ? ok.reduce((s, r) => s + (r.cer ?? 0), 0) / ok.length : null,
    mean_latency_ms: lat.reduce((s, r) => s + (r.latencyMs as number), 0) / Math.max(1, lat.length),
  };
}

/** Group rows by model version id preserving first-seen order, then aggregate (Python dict insertion order). */
export function summaryByVersion<T extends ResultLike & { modelVersionId: number }>(rows: T[]) {
  const by = new Map<number, T[]>();
  for (const r of rows) {
    const list = by.get(r.modelVersionId) ?? [];
    list.push(r);
    by.set(r.modelVersionId, list);
  }
  return Object.fromEntries([...by.entries()].map(([k, v]) => [String(k), agg(v)]));
}

/** RFC 4180 cell: quote when needed, double embedded quotes. */
export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csvRow = (cells: unknown[]) => cells.map(csvCell).join(",") + "\r\n";

/** Order-insensitive deep equality for JSON configs (Python dict ==). */
export function sameJson(a: unknown, b: unknown): boolean {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.keys(v as object)
              .sort()
              .map((k) => [k, canon((v as Record<string, unknown>)[k])])
          )
        : v;
  return JSON.stringify(canon(a ?? {})) === JSON.stringify(canon(b ?? {}));
}
