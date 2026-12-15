# 01: Walking skeleton & local dev stack

**What to build:** The whole app boots locally from a single documented path. `docker compose up` starts Postgres with pgvector; `pnpm dev` starts the Next.js app; a health page queries the database and shows "connected"; Drizzle migrations apply the initial schema; the shadcn base is installed and Vitest runs. This is the walking skeleton every later slice stands on.

**Blocked by:** None (can start immediately)

**Status:** done

**TDD:** yes

- [x] `docker compose up` starts pgvector/pg16 with the extension enabled
- [x] Next.js App Router with TypeScript strict mode and Tailwind renders
- [x] shadcn base is initialized and a sample component renders
- [x] Drizzle connects and an initial migration runs on a fresh DB
- [x] A health page/route queries Postgres and reports "connected" (fails gracefully if down)
- [x] Vitest is configured and a sample test passes
- [x] `.env.example` documents every variable needed to boot
- [x] `pnpm dev` and `pnpm test` succeed from a clean checkout

## Comments

Implemented the walking skeleton on Next.js 16.5 (App Router, TS strict, Tailwind v4, Turbopack) with shadcn/ui (`base-nova`, Base UI, lucide), Drizzle ORM + `postgres` (postgres.js), Drizzle Kit, and Vitest (node env).

Key paths and decisions for later tickets:

- **Postgres host port is 5433** (container 5432) to avoid the local Postgres on 5432. `docker-compose.yml` runs `pgvector/pgvector:pg16` (db `patchpilot`, user/password `patchpilot`), with volume `patchpilot-pgdata`, a `pg_isready` healthcheck, and `docker/initdb/001-vector-extension.sql` to enable pgvector on fresh volumes. `.env.example` and `drizzle.config.ts` fallback use the same port/credentials.
- **DB client:** `src/db/index.ts` exports lazy `getDb()` (throws if `DATABASE_URL` is unset, so build/tests need no DB) plus `closeDb()`. Pool is cached on `globalThis` for HMR. Use `getDb()` for all queries.
- **Schema:** `src/db/schema.ts` is the single schema file with `repositories`, `code_chunks` (`embedding vector(1536)` via custom type, generated `fts tsvector` from `to_tsvector('english', content)`), `pr_reviews`, `review_findings`, cascade FKs, and exported union types for status/severity/category/verification plus `$inferSelect`/`$inferInsert` types. `user_id` is `text` (no users FK yet).
- **Migrations:** `drizzle/0000_lowly_justin_hammer.sql` (journal in `drizzle/meta/`), generated with `pnpm db:generate` and manually prefixed with `CREATE EXTENSION IF NOT EXISTS vector;` (Drizzle Kit does not emit it; remember to keep this when regenerating/adding migrations). Verified on a brand-new database with no extension preinstalled: migration created the extension and all 4 tables.
- **Health:** `src/lib/health.ts` has `checkDatabase` / `checkHealth` with a 2s timeout and sanitized errors. `GET /api/health` (`src/app/api/health/route.ts`) returns 200 `{status:"connected",...}` or 503 `{status:"degraded", checks:{database:{...}}}`; never throws. `/health` page and the `/` landing page render a shadcn Card/Badge status via `src/components/database-status.tsx` (both opt into dynamic rendering). Verified live: 200 connected against compose Postgres, 503 degraded when the container was stopped, 200 again after restart.
- **Next config note:** `cacheComponents` was removed from `next.config.ts` because it is incompatible with `export const dynamic = "force-dynamic"` on the health route; keep this in mind if re-enabling Cache Components later.
- **Scripts:** `pnpm dev`, `build`, `start`, `lint`, `test`, `test:watch`, `db:generate`, `db:migrate`, `db:push`, `db:studio`.
- **Tests:** 15 Vitest tests across health logic (connected / timeout / sanitized error / degraded), `/api/health` route with mocked DB (200, 503 on reject, 503 on missing env), schema shape, and missing `DATABASE_URL`. No live DB needed for `pnpm test`.
- **Verification run:** `pnpm test` (4 files, 15 tests), `pnpm lint`, `pnpm build` all pass; `docker compose up -d` + `pnpm db:migrate` + `pnpm dev` verified; dev server stopped and `docker compose down` run afterward (named volume kept, host port 5433 free).
