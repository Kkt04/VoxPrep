# Migration: SQLAlchemy/Alembic → Drizzle ORM (status log)

## Plan

1. Define the Drizzle schema with the **same table and column names** as the SQLAlchemy models, so the data maps 1:1. Add PostgreSQL types (`jsonb`, `timestamptz`), FK `ON DELETE` rules, CHECK constraints, `updated_at` and `users.token_version`.
2. Generate and review `server/drizzle/0000_initial_schema.sql`, then apply it to a fresh PostgreSQL.
3. Port the routers to TypeScript, keeping the **REST contract identical**, so the frontend only changes its base URL.
4. Reduce Python to a stateless AI service (`ai-service/`). DB lookups it used to do (prompts, question bank, claims, ASR model configs) move to TypeScript and are passed in requests.
5. Import the existing SQLite data (`scripts/import-sqlite.ts`).
6. Test against real PostgreSQL, then switch the frontend to `:4000` and retire `backend/` (routers, SQLAlchemy models, Alembic).

## Status

| Step | Status |
|---|---|
| Drizzle schema (28 tables) + migration generated, reviewed, applied on PostgreSQL 17.12 | Done (51 FKs, 16 CHECKs) |
| Auth (register in a transaction, login, logout revocation, RBAC, rate limiting) | Done; 15 tests on real PostgreSQL |
| Admin router | Done; 20 tests on real PostgreSQL |
| Workspace, interviews, ML-lab routers | In progress |
| Python `ai-service/` | In progress |
| SQLite → PostgreSQL import | Script done; verified on a throwaway DB (all row counts match, IDs/sequences/files preserved). Not yet applied to the main `voxprep` DB |
| Frontend switched to the TS API | Pending (still pointing at the Python backend until the port passes end-to-end tests) |
| Removal of `backend/` SQLAlchemy/Alembic | Pending |
