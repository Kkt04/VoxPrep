"""Minimal in-process sliding-window rate limiter for authentication endpoints.

Scope/limitations: state lives in the worker's memory, so limits are per process and reset on
restart. For multi-worker or multi-instance deployments, back this with Redis instead.
"""
import os
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request


class SlidingWindowLimiter:
    def __init__(self, max_events: int, window_s: float):
        self.max_events = max_events
        self.window_s = window_s
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, q: deque[float], now: float) -> None:
        while q and now - q[0] > self.window_s:
            q.popleft()

    def blocked(self, key: str) -> float:
        """Return seconds until the key may try again (0 when not blocked)."""
        now = time.monotonic()
        with self._lock:
            q = self._events[key]
            self._prune(q, now)
            if len(q) >= self.max_events:
                return max(1.0, self.window_s - (now - q[0]))
            return 0.0

    def hit(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._events[key]
            self._prune(q, now)
            q.append(now)

    def reset(self, key: str) -> None:
        with self._lock:
            self._events.pop(key, None)


def _enabled() -> bool:
    return os.getenv("RATE_LIMIT_ENABLED", "1") != "0"


# Failed logins per (client IP, email): blocks credential stuffing against one account.
failed_login_limiter = SlidingWindowLimiter(int(os.getenv("AUTH_MAX_FAILED_LOGINS", "8")), 15 * 60)
# Registrations per client IP.
register_limiter = SlidingWindowLimiter(int(os.getenv("AUTH_MAX_REGISTRATIONS_PER_HOUR", "30")), 60 * 60)


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def enforce(limiter: SlidingWindowLimiter, key: str) -> None:
    if not _enabled():
        return
    retry = limiter.blocked(key)
    if retry:
        raise HTTPException(429, "Too many attempts. Please try again later.", headers={"Retry-After": str(int(retry))})
