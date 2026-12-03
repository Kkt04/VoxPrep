import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { z } from "zod";

/** Error with an HTTP status. Serialized as {"detail": ...} to match the existing API contract. */
export class HttpError extends Error {
  constructor(
    public status: number,
    public detail: string | unknown,
    public headers: Record<string, string> = {}
  ) {
    super(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
}

export const httpError = (status: number, detail: string | unknown) => new HttpError(status, detail);

/** Wrap an async handler so rejections reach the error middleware. */
export const ah =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown): RequestHandler =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

/** Validate with Zod; failures become 422 with FastAPI-like detail entries. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new HttpError(
      422,
      r.error.issues.map((i) => ({ loc: i.path, msg: i.message, type: i.code }))
    );
  }
  return r.data;
}

/** Non-negative integer path/query param, else 422 (FastAPI behaviour for `int` params). */
export function intParam(v: unknown, name = "id"): number {
  const n = Number(v);
  if (v === undefined || String(v).trim() === "" || !Number.isInteger(n) || n < 0) {
    throw new HttpError(422, `${name} must be an integer`);
  }
  return n;
}

export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
export const round = (v: number, digits = 1) => Math.round(v * 10 ** digits) / 10 ** digits;

function pgCode(e: unknown): string | undefined {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code ?? err?.cause?.code;
}
export const isUniqueViolation = (e: unknown) => pgCode(e) === "23505";
export const isFkViolation = (e: unknown) => pgCode(e) === "23503";
export const isCheckViolation = (e: unknown) => pgCode(e) === "23514";
