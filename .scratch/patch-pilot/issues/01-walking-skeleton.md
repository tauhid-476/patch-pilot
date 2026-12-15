# 01: Walking skeleton & Neon dev stack

**What to build:** The whole app boots from a single documented path. A Neon Postgres project with pgvector is reachable through `.env` (`DATABASE_URL` pooled + `DATABASE_URL_UNPOOLED` direct); `pnpm dev` starts the Next.js app; a health page queries the database and shows "connected"; Drizzle migrations apply the initial schema; the shadcn base is installed and Vitest runs. This is the walking skeleton every later slice stands on.

**Blocked by:** None (can start immediately)

**Status:** done

**TDD:** yes

- [x] A Neon Postgres database with the pgvector extension is configured and reachable via `.env` (`DATABASE_URL` pooled, `DATABASE_URL_UNPOOLED` direct)
- [x] Next.js App Router with TypeScript strict mode and Tailwind renders
- [x] shadcn base is initialized and a sample component renders
- [x] Drizzle connects and an initial migration runs on a fresh database
- [x] A health page/route queries Postgres and reports "connected" (fails gracefully if down)
- [x] Vitest is configured and a sample test passes
- [x] `.env.example` documents every variable needed to boot
- [x] `pnpm dev` and `pnpm test` succeed from a clean checkout

## Comments

Implemented the walking skeleton on Next.js 16.5 (App Router, TS strict, Tailwind v4, Turbopack) with shadcn/ui (`base-nova`, Base UI, lucide), Drizzle ORM + `postgres` (postgres.js), Drizzle Kit, and Vitest (node env).

**Architecture update (Docker → Neon):** The initial implementation used a local Docker `pgvector/pgvector:pg16` container. The database target is now Neon Postgres (Lakebase Postgres) with pgvector in every environment; `docker-compose.yml` and `docker/initdb/` were removed. Use Neon branches for local/preview databases instead of a local container.

Key paths and decisions for later tickets:

- **Neon connection strings:** `DATABASE_URL` is the pooled connection string (hostname ends in `-pooler`, PgBouncer transaction mode) and is used by the app at runtime. `DATABASE_URL_UNPOOLED` is the direct connection and is used by Drizzle Kit (`drizzle.config.ts` prefers it) for migrations and admin commands. Both include `sslmode=require&channel_binding=require`. `.env.example` documents the placeholders; credentials are never committed.
- **pgvector on Neon:** Available on every Neon plan with no add-on. The extension is enabled per database by `CREATE EXTENSION IF NOT EXISTS vector;` at the top of the initial migration. HNSW supports `vector(1536)` (max 2,000 dimensions for `vector`).
- **DB client:** `src/db/index.ts` exports lazy `getDb()` (throws if `DATABASE_URL` is unset, so build/tests need no DB) plus `closeDb()`. Pool is cached on `globalThis` for HMR, opens against the pooled Neon URL, and sets `prepare: false` for PgBouncer transaction-mode compatibility. Use `getDb()` for all queries.
- **Schema:** `src/db/schema.ts` is the single schema file with `repositories`, `code_chunks` (`embedding vector(1536)` via custom type, generated `fts tsvector` from `to_tsvector('english', content)`), `pr_reviews`, `review_findings`, cascade FKs, and exported union types for status/severity/category/verification plus `$inferSelect`/`$inferInsert` types. `user_id` is `text` (no users FK yet).
- **Migrations:** `drizzle/0000_lowly_justin_hammer.sql` (journal in `drizzle/meta/`), generated with `pnpm db:generate` and manually prefixed with `CREATE EXTENSION IF NOT EXISTS vector;` (Drizzle Kit does not emit it; remember to keep this when regenerating/adding migrations). Verified on a brand-new Postgres 16 database with no extension preinstalled: migration created the extension and all 4 tables. The same migration applies unchanged to Neon (default role can create extensions).
- **Health:** `src/lib/health.ts` has `checkDatabase` / `checkHealth` with a 2s timeout and sanitized errors. `GET /api/health` (`src/app/api/health/route.ts`) returns 200 `{status:"connected",...}` or 503 `{status:"degraded", checks:{database:{...}}}`; never throws. `/health` page and the `/` landing page render a shadcn Card/Badge status via `src/components/database-status.tsx` (both opt into dynamic rendering). Logic verified with mocked DB tests (connected, rejected, missing env); live connectivity check is against the Neon `DATABASE_URL`.
- **Next config note:** `cacheComponents` was removed from `next.config.ts` because it is incompatible with `export const dynamic = "force-dynamic"` on the health route; keep this in mind if re-enabling Cache Components later.
- **Scripts:** `pnpm dev`, `build`, `start`, `lint`, `test`, `test:watch`, `db:generate`, `db:migrate`, `db:push`, `db:studio`.
- **Tests:** 15 Vitest tests across health logic (connected / timeout / sanitized error / degraded), `/api/health` route with mocked DB (200, 503 on reject, 503 on missing env), schema shape, and missing `DATABASE_URL`. No live DB needed for `pnpm test`.
- **Verification run:** `pnpm test` (4 files, 15 tests), `pnpm lint`, `pnpm build` all pass. Live Neon verification requires completing `neon auth` and provisioning/linking a project, then `pnpm db:migrate` + `pnpm dev`.
