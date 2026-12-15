# PatchPilot

Automated codebase reviewer and verified bug-fix agent. See [`SPEC.md`](./SPEC.md)
for the full product spec.

This repository is currently at **ticket 01: walking skeleton**. The app boots
locally with Postgres + pgvector, Drizzle migrations, a database health check,
shadcn/ui, and Vitest.

## Stack

- Next.js (App Router, TypeScript strict) + Tailwind CSS v4 + shadcn/ui
- PostgreSQL 16 with the `pgvector` extension
- Drizzle ORM + Drizzle Kit (migrations in `drizzle/`)
- `postgres` (postgres.js) driver
- Vitest (node environment)

## Requirements

- Node.js 24+
- pnpm 11+ (`packageManager` is pinned in `package.json`)
- Docker Desktop (or another Docker runtime with `docker compose`)

## Setup

```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment
cp .env.example .env

# 3. Start Postgres with pgvector (host port 5433)
docker compose up -d

# 4. Apply the initial migration
pnpm db:migrate

# 5. Start the app
pnpm dev
```

Then open:

- <http://localhost:3000> — landing page with a live database status card
- <http://localhost:3000/health> — health page
- <http://localhost:3000/api/health> — JSON health probe

`/api/health` returns `200` with `{ "status": "connected" }` when Postgres
answers `select 1`, and `503` with `{ "status": "degraded" }` when it does not.
The probe has a 2 second timeout and never crashes the process.

### Postgres port

`docker-compose.yml` publishes the database on **host port 5433** because a
local Postgres commonly occupies 5432. If you change it, update `DATABASE_URL`
in `.env`/`.env.example` to match. The database credentials are
`patchpilot` / `patchpilot` / `patchpilot`.

The container runs `docker/initdb/001-vector-extension.sql` on a fresh volume,
which executes `CREATE EXTENSION IF NOT EXISTS vector;`. The same statement is
also at the top of the initial Drizzle migration so a fresh database provisioned
by any means works.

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
| `pnpm db:migrate`  | Apply migrations to `DATABASE_URL`                   |
| `pnpm db:push`     | Push schema directly (development shortcut)          |
| `pnpm db:studio`   | Open Drizzle Studio                                  |

## Layout

```text
docker-compose.yml           Postgres 16 + pgvector, host port 5433
docker/initdb/               One-time SQL run on a fresh DB volume
drizzle.config.ts            Drizzle Kit config
drizzle/                     Generated SQL migrations + journal
src/db/index.ts              Lazy Drizzle client (postgres.js pool)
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
already present in the initial migration). On an existing database the
extension is created by the container init script, so migrations only need it
on truly fresh databases.
