import { eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import { db } from "../db/client.js";
import { users } from "../db/schema/index.js";
import { HttpError } from "./http.js";
import { logger, setRequestUser } from "./logger.js";
import { decodeToken } from "./security.js";

export type Role = "candidate" | "reviewer" | "admin";
export type AuthUser = typeof users.$inferSelect;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/** Bearer JWT → active user. Tokens issued before the last logout or role change are rejected (token_version). */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const h = req.headers.authorization ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    if (!token) return next(new HttpError(401, "Not authenticated"));
    let claims;
    try {
      claims = decodeToken(token);
    } catch {
      return next(new HttpError(401, "Invalid or expired token"));
    }
    const id = Number(claims.sub);
    if (!Number.isInteger(id)) return next(new HttpError(401, "Invalid or expired token"));
    const [u] = await db().select().from(users).where(eq(users.id, id)).limit(1);
    if (!u || !u.isActive) {
      logger.warn({ action: "auth_token_rejected", reason: "user_inactive_or_missing", targetUserId: id }, "Authentication rejected");
      return next(new HttpError(401, "User inactive or missing"));
    }
    if ((claims.tv ?? 0) !== u.tokenVersion) {
      logger.warn({ action: "auth_token_rejected", reason: "session_revoked", targetUserId: u.id }, "Authentication rejected");
      return next(new HttpError(401, "Session has been revoked"));
    }
    req.user = u;
    setRequestUser(u.id, u.role);
    next();
  } catch (e) {
    next(e);
  }
}

export const requireRoles =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new HttpError(401, "Not authenticated"));
    if (!roles.includes(req.user.role as Role)) return next(new HttpError(403, "Insufficient permissions"));
    next();
  };

/** Accessor for handlers mounted behind requireAuth. */
export function me(req: Request): AuthUser {
  if (!req.user) throw new HttpError(401, "Not authenticated");
  return req.user;
}

export const isStaff = (u: AuthUser) => u.role === "reviewer" || u.role === "admin";
