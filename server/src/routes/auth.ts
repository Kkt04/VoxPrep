import { eq, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { config, demoAuthEnabled } from "../config.js";
import { db } from "../db/client.js";
import { candidateProfiles, users } from "../db/schema/index.js";
import { DEMO_ACCOUNTS } from "../db/seed.js";
import { audit } from "../lib/audit.js";
import { me, requireAuth } from "../lib/auth.js";
import { ah, HttpError, isUniqueViolation, parse } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { enforce, failedLoginLimiter, registerLimiter } from "../lib/rateLimit.js";
import { createToken, hashPassword, verifyPassword } from "../lib/security.js";

const RegisterIn = z.object({
  email: z.email().max(255),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(8).max(128),
});
const LoginIn = z.object({
  email: z.string().min(3).max(255).regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/),
  password: z.string().max(256),
  remember_me: z.boolean().optional().default(false),
});

const clientIp = (ip: string | undefined) => ip ?? "unknown";

export function authRouter() {
  const r = Router();

  r.post(
    "/auth/register",
    ah(async (req, res) => {
      const ip = clientIp(req.ip);
      enforce(registerLimiter(), ip);
      registerLimiter().hit(ip);
      const body = parse(RegisterIn, req.body);
      const email = body.email.toLowerCase();
      try {
        // User + empty candidate profile are created atomically.
        const u = await db().transaction(async (tx) => {
          const [created] = await tx
            .insert(users)
            .values({ email, name: body.name, passwordHash: hashPassword(body.password), role: "candidate" })
            .returning();
          await tx.insert(candidateProfiles).values({ userId: created.id });
          await audit(created.id, "register", `user:${created.id}`, "", tx, { role: created.role });
          return created;
        });
        logger.info({ event: "auth_register", targetUserId: u.id, role: u.role }, "User registered");
        res.status(201).json({ id: u.id, email: u.email, role: u.role });
      } catch (e) {
        if (isUniqueViolation(e)) {
          logger.warn({ event: "auth_register_conflict" }, "Registration rejected: email exists");
          throw new HttpError(409, "Email already registered");
        }
        throw e;
      }
    })
  );

  r.post(
    "/auth/login",
    ah(async (req, res) => {
      const body = parse(LoginIn, req.body);
      const email = body.email.toLowerCase();
      const key = `${clientIp(req.ip)}|${email}`;
      enforce(failedLoginLimiter(), key);
      const [u] = await db().select().from(users).where(eq(users.email, email)).limit(1);
      if (!u || !u.isActive || !verifyPassword(body.password, u.passwordHash)) {
        failedLoginLimiter().hit(key);
        await audit(u?.id ?? null, "login_failed", email, "", undefined, { role: u?.role ?? "" });
        logger.warn({ event: "auth_login_failed", targetUserId: u?.id ?? null }, "Login failed");
        throw new HttpError(401, "Invalid credentials");
      }
      failedLoginLimiter().reset(key);
      await audit(u.id, "login", `user:${u.id}`, "", undefined, { role: u.role });
      logger.info({ event: "auth_login_success", targetUserId: u.id, role: u.role }, "User logged in");
      const token = createToken(u.id, u.role, u.tokenVersion, body.remember_me ? 60 * 24 * 7 : undefined);
      res.json({ access_token: token, token_type: "bearer", role: u.role });
    })
  );

  r.get(
    "/auth/demo-accounts",
    ah(async (_req, res) => {
      const c = config();
      if (!demoAuthEnabled(c)) throw new HttpError(404, "Not found");
      res.json({
        enabled: true,
        accounts: DEMO_ACCOUNTS.map((a) => ({ role: a.role, name: a.name, email: a.email, password: c.demoUserPassword })),
      });
    })
  );

  r.get(
    "/auth/me",
    requireAuth,
    ah(async (req, res) => {
      const u = me(req);
      res.json({ id: u.id, email: u.email, name: u.name, role: u.role });
    })
  );

  // Logout revokes every token issued so far for this user (server-side session invalidation).
  r.post(
    "/auth/logout",
    requireAuth,
    ah(async (req, res) => {
      const u = me(req);
      await db()
        .update(users)
        .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
        .where(eq(users.id, u.id));
      await audit(u.id, "logout", `user:${u.id}`, "", undefined, { role: u.role });
      logger.info({ event: "auth_logout", targetUserId: u.id, role: u.role }, "User logged out");
      res.json({ logged_out: true });
    })
  );

  return r;
}
