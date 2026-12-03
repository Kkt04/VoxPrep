/** In-process sliding-window limiter (per worker). Use Redis for multi-instance deployments. */
import { config } from "../config.js";
import { HttpError } from "./http.js";

export class SlidingWindowLimiter {
  private events = new Map<string, number[]>();
  constructor(
    public maxEvents: number,
    public windowMs: number
  ) {}
  private prune(key: string, now: number): number[] {
    const q = (this.events.get(key) ?? []).filter((t) => now - t <= this.windowMs);
    this.events.set(key, q);
    return q;
  }
  blockedFor(key: string): number {
    const now = Date.now();
    const q = this.prune(key, now);
    return q.length >= this.maxEvents ? Math.max(1000, this.windowMs - (now - q[0])) : 0;
  }
  hit(key: string) {
    const now = Date.now();
    this.prune(key, now).push(now);
  }
  reset(key: string) {
    this.events.delete(key);
  }
}

let failed: SlidingWindowLimiter | null = null;
let register: SlidingWindowLimiter | null = null;
export const failedLoginLimiter = () => (failed ??= new SlidingWindowLimiter(config().maxFailedLogins, 15 * 60_000));
export const registerLimiter = () =>
  (register ??= new SlidingWindowLimiter(config().maxRegistrationsPerHour, 60 * 60_000));

export function enforce(l: SlidingWindowLimiter, key: string) {
  if (!config().rateLimitEnabled) return;
  const ms = l.blockedFor(key);
  if (ms) {
    throw new HttpError(429, "Too many attempts. Please try again later.", {
      "Retry-After": String(Math.ceil(ms / 1000)),
    });
  }
}
