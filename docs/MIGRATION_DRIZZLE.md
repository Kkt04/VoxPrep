# Migration: SQLAlchemy/Alembic → Drizzle ORM (status log)

## Plan

1. Define the Drizzle schema with the **same table and column names** as the legacy SQLAlchemy models, adding PostgreSQL types (`jsonb`, `timestamptz`), FK `ON DELETE` rules, CHECK constraints, `updated_at`, and `users.token_version`.
2. Generate and review SQL migrations under `server/drizzle/`, applied to PostgreSQL 17.
3. Port all routers to TypeScript (`server/`), keeping the REST contract consistent.
4. Isolate Python to a stateless AI/speech service (`ai-service/`). No SQLAlchemy models or Alembic migrations remain.
5. Import legacy SQLite data (`server/scripts/import-sqlite.ts`, reading `backend/voxprep.db` read-only).
6. Switch the frontend to `server/` (`:4000` locally, same-origin `/api` on Vercel) and retire obsolete SQLAlchemy/Alembic source files while preserving `backend/voxprep.db` for data import.

## Status

| Step | Status |
|---|---|
| Drizzle schema (34 tables) + migrations `0000`–`0003` | Done (applied and verified against PostgreSQL 17.12) |
| Auth, Workspace, Questions, Interviews, Live Video Interviews, Staff, Admin, ML-lab routers | Done (116 integration tests passing on real PostgreSQL) |
| Stateless Python `ai-service/` (FastAPI, zero DB) | Done (99 pytest tests passing) |
| SQLite → PostgreSQL importer (`db:import-sqlite`) | Done; preserves IDs, sequences, and files (`backend/voxprep.db` retained intact) |
| Frontend switched to TypeScript API (`:4000` dev / same-origin prod) | Done |
| Obsolete SQLAlchemy & Alembic source code removed | Done (`backend/app`, `backend/alembic` removed; `backend/voxprep.db` preserved) |
