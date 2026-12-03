import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "../config.js";

const ITER = 200_000;

/** PBKDF2-SHA256, format `pbkdf2$<iter>$<salt hex>$<key hex>`. Identical to the previous Python backend,
 *  so imported users keep their passwords. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const dk = pbkdf2Sync(password, salt, ITER, 32, "sha256");
  return `pbkdf2$${ITER}$${salt.toString("hex")}$${dk.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [algo, it, saltHex, dkHex] = stored.split("$");
    if (algo !== "pbkdf2" || !it || !saltHex || !dkHex) return false;
    const expected = Buffer.from(dkHex, "hex");
    const calc = pbkdf2Sync(password, Buffer.from(saltHex, "hex"), Number(it), expected.length, "sha256");
    return calc.length === expected.length && timingSafeEqual(calc, expected);
  } catch {
    return false;
  }
}

export interface TokenClaims {
  sub: string;
  role: string;
  tv: number;
}

export function createToken(userId: number, role: string, tokenVersion: number, expiresMinutes?: number): string {
  const mins = expiresMinutes ?? config().tokenMinutes;
  return jwt.sign({ sub: String(userId), role, tv: tokenVersion }, config().secretKey, {
    algorithm: "HS256",
    expiresIn: mins * 60,
  });
}

export function decodeToken(token: string): TokenClaims {
  return jwt.verify(token, config().secretKey, { algorithms: ["HS256"] }) as TokenClaims;
}
