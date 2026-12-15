# PatchPilot

Automated codebase reviewer and verified bug-fix agent. See [`SPEC.md`](./SPEC.md)
for the full product spec.

This repository is currently at **ticket 01: walking skeleton**. The app boots
against Neon Postgres with pgvector, Drizzle migrations, a database health
check, shadcn/ui, and Vitest.

## Stack

- Next.js (App Router, TypeScript strict) + Tailwind CSS v4 + shadcn/ui
- Neon Postgres (Lakebase Postgres) with the `pgvector` extension
- Drizzle ORM + Drizzle Kit (migrations in `drizzle/`)
- `postgres` (postgres.js) driver
- Vitest (node environment)

## Requirements

- Node.js 24+
- pnpm 11+ (`packageManager` is pinned in `package.json`)
- A Neon account and a Neon project (use the Neon Console or the Neon CLI:
  `npm install -g neon@latest`)

## Setup

```bash
# 1. Install dependencies
pnpm install

# 2. Sign in to Neon and link or create a project
neon auth
neon link                 # link an existing project, or:
neon projects create

# 3. Configure environment
cp .env.example .env
# Copy the connection strings from `neon connection-string --pooled` and
# `neon connection-string` (or Connect in the Neon Console) into
# DATABASE_URL (pooled) and DATABASE_URL_UNPOOLED (direct).

# 4. Apply the initial migration (uses the direct connection)
pnpm db:migrate

# 5. Start the app (uses the pooled connection)
pnpm dev
```

Then open:

- <http://localhost:3000> — landing page with a live database status card
- <http://localhost:3000/health> — health page
- <http://localhost:3000/api/health> — JSON health probe

`/api/health` returns `200` with `{ "status": "connected" }` when Postgres
answers `select 1`, and `503` with `{ "status": "degraded" }` when it does not.
The probe has a 2 second timeout and never crashes the process.

### Neon connection strings

Neon exposes two connection strings; keep both in `.env` and never commit them:

- **`DATABASE_URL` (pooled)** — hostname ends in `-pooler`. Used by the app at
  runtime. Neon pooling runs PgBouncer in transaction mode; `src/db/index.ts`
  sets `prepare: false` so postgres.js is compatible.
- **`DATABASE_URL_UNPOOLED` (direct)** — used by Drizzle Kit migrations
  (`drizzle.config.ts` prefers it) and admin commands such as
  `CREATE EXTENSION` / `CREATE INDEX`.

Both URLs must include `sslmode=require&channel_binding=require` (Neon requires
TLS). Use Neon branches to give each developer/preview environment an isolated
database without changing application code. If a connection string leaks, reset
the role password in Neon and update `.env`.

### pgvector on Neon

`pgvector` is available on every Neon plan with no add-on. The initial migration
uses the direct connection and starts with `CREATE EXTENSION IF NOT EXISTS vector;`
(the extension is per database, so the migration enables it on each branch).
Embeddings are stored in `vector(1536)`; pgvector HNSW indexes support up to
2,000 dimensions for `vector`, so 1536 fits. Ticket 06 adds the
`vector_cosine_ops` HNSW index and the GIN index on `fts`.

Verify the extension after migrating:

```sql
SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';
```

## Scripts

| Script             | Description                                          |
| ------------------ | ---------------------------------------------------- |
| `pnpm dev`         | Start Next.js in development                         |
| `pnpm build`       | Production build (does not require a live database)  |
| `pnpm start`       | Serve the production build                           |
| `pnpm lint`        | ESLint                                               |
| `pnpm test`        | Run Vitest once                                      |
| `pnpm test:watch`  | Run Vitest in watch mode                             |
| `pnpm db:generate` | Generate SQL migrations from `src/db/schema.ts`      |
| `pnpm db:migrate`  | Apply migrations to `DATABASE_URL_UNPOOLED`          |
| `pnpm db:push`     | Push schema directly (development shortcut)          |
| `pnpm db:studio`   | Open Drizzle Studio                                  |

## Layout

```text
.env.example                 Neon pooled + direct connection strings
drizzle.config.ts            Drizzle Kit config (prefers unpooled URL)
drizzle/                     Generated SQL migrations + journal
src/db/index.ts              Lazy Drizzle client (postgres.js pool, pooled URL)
src/db/schema.ts             Core tables: repositories, code_chunks,
                             pr_reviews, review_findings
src/lib/health.ts            Timeout-safe database health checks
src/app/api/health/route.ts  JSON health probe (200 / 503)
src/app/page.tsx             Landing page with DB status
src/app/health/page.tsx      Health page
```

## Database schema

The initial migration creates the four core tables from the spec:

- `repositories` — connected GitHub repos (`user_id` is text for Better-Auth)
- `code_chunks` — AST chunks with `embedding vector(1536)` and a generated
  `fts tsvector` column (`to_tsvector('english', content)`)
- `pr_reviews` — one row per reviewed PR commit
- `review_findings` — findings with verification status, sandbox logs, attempts

Indexes (HNSW, GIN) and additional query indexes arrive in later tickets.

## Regenerating migrations

```bash
pnpm db:generate
```

Drizzle Kit does not emit `CREATE EXTENSION IF NOT EXISTS vector;`. After
generating, ensure the first migration still starts with that statement (it is
already present in the initial migration). On a fresh Neon database the
migration enables pgvector itself as long as the connecting role can create
extensions (the default `neondb_owner` role can). If you use a restricted role,
run `CREATE EXTENSION IF NOT EXISTS vector;` once in the Neon SQL Editor.
