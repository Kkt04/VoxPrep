#!/usr/bin/env bash
# Runs the new VoxPrep stack for local development, next to (not instead of) the legacy backend:
#   PostgreSQL :5433 (embedded, data in server/.pgdata) · ai-service :8001 · TypeScript API :4000
# The web app then needs frontend/.env.local → NEXT_PUBLIC_API_URL=http://127.0.0.1:4000 (run `npm run dev` in frontend/).
# Settings come from the root .env; the variables below override only what the new stack needs, so the
# legacy backend (SQLite on :8000) keeps working from the same .env. Ctrl+C stops everything.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$ROOT/.dev-logs"; mkdir -p "$LOG"
PG_PORT="${LOCAL_PG_PORT:-5433}"; AI_PORT="${AI_PORT:-8001}"; API_PORT="${API_PORT:-4000}"

export DATABASE_URL="${NEW_STACK_DATABASE_URL:-postgresql://voxprep:voxprep@127.0.0.1:$PG_PORT/voxprep}"
export PYTHON_AI_SERVICE_URL="http://127.0.0.1:$AI_PORT"
export PORT="$API_PORT"
export CORS_ORIGINS="${CORS_ORIGINS_NEW:-http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001}"

grep -qE '^AI_SERVICE_TOKEN=.+' "$ROOT/.env" 2>/dev/null || [ -n "${AI_SERVICE_TOKEN:-}" ] || {
  echo "AI_SERVICE_TOKEN is empty in .env. Generate one: python3 -c \"import secrets;print(secrets.token_urlsafe(32))\""; exit 1; }

pids=()
cleanup() { echo; echo "stopping…"; for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; wait 2>/dev/null; }
trap cleanup EXIT INT TERM
listening() { lsof -iTCP:"$1" -sTCP:LISTEN -n -P >/dev/null 2>&1; }
wait_for() { for _ in $(seq 1 60); do listening "$1" && return 0; sleep 1; done; echo "$2 did not start; see $LOG"; exit 1; }

if listening "$PG_PORT"; then echo "postgres  :$PG_PORT already running"; else
  (cd "$ROOT/server" && LOCAL_PG_PORT="$PG_PORT" npx tsx scripts/local-postgres.ts >"$LOG/postgres.log" 2>&1) & pids+=($!)
  wait_for "$PG_PORT" postgres; echo "postgres  :$PG_PORT"
fi
(cd "$ROOT/server" && npx tsx src/db/migrate.ts >"$LOG/migrate.log" 2>&1) && echo "migrations applied"

if listening "$AI_PORT"; then echo "ai-service :$AI_PORT already running"; else
  PY="$ROOT/ai-service/.venv/bin/python"; [ -x "$PY" ] || PY=python3
  (cd "$ROOT/ai-service" && "$PY" -m uvicorn app.main:app --host 127.0.0.1 --port "$AI_PORT" >"$LOG/ai-service.log" 2>&1) & pids+=($!)
  wait_for "$AI_PORT" ai-service; echo "ai-service :$AI_PORT"
fi

if listening "$API_PORT"; then echo "api :$API_PORT already in use"; exit 1; fi
(cd "$ROOT/server" && npx tsx watch src/index.ts >"$LOG/server.log" 2>&1) & pids+=($!)
wait_for "$API_PORT" "TypeScript API"; echo "api       :$API_PORT  (logs: $LOG)"
grep -m1 "AI service" "$LOG/server.log" || true
echo "Ready. Ctrl+C to stop."
wait
