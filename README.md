# PatchPilot

Automated codebase reviewer and verified bug-fix agent. PatchPilot indexes connected GitHub repositories with AST-aware chunking (`web-tree-sitter`), retrieves relevant cross-file context via hybrid search (`pgvector` cosine similarity + Postgres FTS Reciprocal Rank Fusion), generates structured pull request reviews, and **deterministically verifies critical/high fixes inside an isolated E2B Firecracker microVM sandbox** before posting results back to GitHub.

See [`SPEC.md`](./SPEC.md) for the architecture specification.

## Stack

- **Framework:** Next.js 16 (App Router, TypeScript strict) + Tailwind CSS v4 + shadcn/ui (`@base-ui/react`)
- **Database & ORM:** Lakebase Postgres on Neon with `pgvector` + Drizzle ORM (`postgres.js`)
- **Background Jobs:** Inngest (durable step functions, retries, per-repo concurrency limits)
- **AI / Agent Layer:** Vercel AI SDK (`ai` v7) with OpenAI, Anthropic, and Google Gemini (BYOK)
- **Code Execution Sandbox:** E2B (`e2b` SDK via `sandbox.commands.run()`)
- **Code Parsing:** `web-tree-sitter` (TypeScript, TSX, JavaScript, Python) with line-window fallback
- **GitHub Integration:** `@octokit/app` + HMAC-verified webhooks + PR inline review suggestions
- **Auth & Vault:** Better-Auth (GitHub OAuth) + AES-256-GCM per-user credential vault
- **Tests:** Vitest

## Requirements

- Node.js 24+
- pnpm 11+ (`packageManager` is pinned in `package.json`)
- A Neon account and project ([Neon CLI](https://neon.com/docs/cli/install): `npm install -g neon@latest`)
- A GitHub OAuth App (for user sign-in)
- Optional for full webhook/sandbox flows: a GitHub App + E2B account + LLM/Embeddings API keys (configured per-user in Settings, or platform fallback keys for 1-Click Demo Mode)

## Quick Start

```bash
# 1. Install dependencies
pnpm install

# 2. Authenticate with Neon and link the project (or create a dev branch)
neon auth
neon link
neon checkout dev/$(whoami) --create    # creates an isolated dev branch & pulls env

# 3. Copy the remaining env template values
cp -n .env.example .env
# Ensure DATABASE_URL and DATABASE_URL_UNPOOLED from `neon checkout` are preserved,
# then fill in:
#   BETTER_AUTH_SECRET          openssl rand -base64 32
#   CREDENTIALS_ENCRYPTION_KEY  openssl rand -base64 32
#   GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET

# 4. Apply Drizzle migrations (uses direct DATABASE_URL_UNPOOLED + enables pgvector)
pnpm db:migrate

# 5. Start Next.js + Inngest Dev Server together
pnpm dev:all
```

To also expose a local webhook tunnel for GitHub App webhooks:

```bash
pnpm dev:live
```

Open:

- <http://localhost:3000> — landing page with live database health indicator
- <http://localhost:3000/login> — GitHub OAuth sign-in
- <http://localhost:3000/dashboard> — overview & 1-Click Demo Mode launcher
- <http://localhost:3000/dashboard/repos> — connect GitHub repositories, inspect AST chunks, run hybrid search & sandbox smoke tests
- <http://localhost:3000/dashboard/reviews> — PR review timeline, side-by-side verified diffs, sandbox logs, token/cost metrics
- <http://localhost:3000/dashboard/settings> — BYOK credential vault & model preferences
- <http://localhost:3000/health> / <http://localhost:3000/api/health> — dependency health probes (`200` connected / `503` degraded, 2s timeout)

## Neon Branching, Connection Strings & pgvector

All environments target **Lakebase Postgres on Neon** using the exact same Drizzle migrations in `drizzle/`.

### 1. Branch-per-environment workflow (`dev` / `preview` / `production`)

Use Neon copy-on-write branches so every environment has an isolated database without code changes:

| Environment | Neon branch | How to provision / refresh |
| --- | --- | --- |
| **Production** | `main` (protected) | Default branch (`neon branches set-default main`). Apply migrations via CI/CD on release. |
| **Preview (PR / Staging)** | `preview/<pr-or-env>` | `neon branches create --name preview/pr-123 --parent main --expires-at 2026-12-31T00:00:00Z` |
| **Local Development** | `dev/<developer>` | `neon checkout dev/<name> --create` (updates `.neon` and pulls branch URLs into `.env`). Refresh anytime with `neon branches reset dev/<name> --parent`. |

When creating a branch in CI without writing `.env` to disk, use `--no-secrets` / `neon connection-string`:

```bash
# Fetch pooled & direct connection strings for any branch
DATABASE_URL="$(neon connection-string preview/pr-123 --pooled)"
DATABASE_URL_UNPOOLED="$(neon connection-string preview/pr-123)"

# Run the exact same migrations on that branch
DATABASE_URL="$DATABASE_URL" DATABASE_URL_UNPOOLED="$DATABASE_URL_UNPOOLED" pnpm db:migrate
```

### 2. Pooled vs direct connection strings

Neon exposes two endpoints per branch; keep both configured in every environment:

- **`DATABASE_URL` (pooled)** — hostname contains `-pooler` and routes through PgBouncer in transaction mode. Used by the Next.js app and Inngest workers at runtime (`src/db/index.ts` configures `prepare: false` for PgBouncer compatibility).
- **`DATABASE_URL_UNPOOLED` (direct)** — direct Postgres endpoint without `-pooler`. Used by `drizzle.config.ts` for `pnpm db:migrate` / `pnpm db:push` and DDL operations (`CREATE EXTENSION`, `CREATE INDEX`).

Both connection strings must include `sslmode=require&channel_binding=require`.

### 3. `pgvector` extension & index setup

`pgvector` is built into every Neon branch with no add-on required. Because Postgres extensions are per-database:

1. `drizzle/0000_lowly_justin_hammer.sql` begins with `CREATE EXTENSION IF NOT EXISTS vector;`
2. `code_chunks.embedding` uses `vector(1536)` (fitting within pgvector's 2,000-dimension HNSW limit) and `code_chunks.fts` uses a generated `tsvector` column.
3. `drizzle/0006_condemned_victor_mancha.sql` creates the `code_chunks_embedding_hnsw_idx` (`USING hnsw (embedding vector_cosine_ops)`) and `code_chunks_fts_gin_idx` (`USING gin (fts)`) indexes.

Running `pnpm db:migrate` against any fresh Neon branch (`dev`, `preview`, or `production`) enables `pgvector`, creates all tables, and builds all indexes automatically. You can verify a branch with:

```sql
SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';
SELECT indexname FROM pg_indexes WHERE tablename = 'code_chunks';
```

> **Note:** If you regenerate migrations with `pnpm db:generate`, verify that the initial migration still opens with `CREATE EXTENSION IF NOT EXISTS vector;`. If a restricted Postgres role cannot run `CREATE EXTENSION`, execute `CREATE EXTENSION IF NOT EXISTS vector;` once as `neondb_owner` in the Neon SQL Editor before running `pnpm db:migrate`.

## GitHub App & Webhook Setup

1. Create a GitHub OAuth App (`http://localhost:3000/api/auth/callback/github`) and set `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`.
2. Create a GitHub App:
   - **Setup URL:** `<origin>/api/github/install/callback`
   - **Webhook URL:** `<origin>/api/webhooks/github` (verified via `GITHUB_APP_WEBHOOK_SECRET`)
   - **Permissions:** `Contents: Read-only`, `Pull requests: Read & write`, `Metadata: Read-only`
   - **Events:** `Pull request`, `Push`
3. Set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (with literal `\n` escapes on one line), `GITHUB_APP_WEBHOOK_SECRET`, and optionally `GITHUB_APP_SLUG`.

## Security, Timeouts & Resilience

- **Explicit timeouts & structured errors on every external call:**
  - **GitHub (`src/lib/github/client.ts`):** `GITHUB_TIMEOUT_MS = 10_000` enforced via `withTimeout` + `AbortSignal`, throwing `GitHubApiError` (`status: 504`, `code: "timeout"` on timeout).
  - **Embeddings (`src/lib/embeddings/client.ts`):** `EMBEDDINGS_TIMEOUT_MS = 20_000` enforced via `withTimeout` + `AbortSignal`, throwing `EmbeddingsProviderError` (`status: 504`, `code: "timeout"` on timeout).
  - **LLM Review & Fix Verification (`src/lib/reviews/agent.ts`, `src/lib/sandbox/verify-loop.ts`):** `LLM_TIMEOUT_MS = 60_000` / `VERIFICATION_AGENT_TIMEOUT_MS = 60_000`, throwing `LlmCallError` (`status: 504`, `code: "timeout"`).
  - **E2B Sandbox (`src/lib/sandbox/client.ts`):** `DEFAULT_SANDBOX_TIMEOUT_MS = 180_000`, `DEFAULT_COMMAND_TIMEOUT_MS = 120_000`, `DEFAULT_SANDBOX_REQUEST_TIMEOUT_MS = 30_000` across creation, command runs, file read/write, and `kill()`, throwing `SandboxUnavailableError` (`status: 504`, `code: "timeout"`).
  - **Credential Validation & DB Health (`src/lib/credentials/validate.ts`, `src/lib/health.ts`):** `8_000ms` provider probe timeout and `2_000ms` Postgres health-check timeout.
- **Consistent structured logging (`src/lib/logging.ts`):** All server logs emit single-line JSON `{ timestamp, level, event, ... }` with automatic secret redaction across string fields, error objects, and sensitive key names.
- **Secret redaction (`src/lib/sandbox/redact.ts`):** Strips API keys (`sk-*`, `AIza*`, `e2b_*`, `gh*_*`, `github_pat_*`, `napi_*`, `vck_*`, `signkey-*`), `Bearer`/`Basic` headers, PEM private keys, git `x-access-token` URLs, Neon/Postgres connection strings (`postgres://` / `postgresql://`), and runtime env secrets from LLM prompts, embedding queries, structured logs, persisted `errorMessage`, and saved `sandboxLogs`.
- **Key rotation:** If a Neon connection string or provider/GitHub secret is ever exposed, rotate the Neon role password or provider key immediately and update `.env` / deployment secrets.

## Scripts

| Script | Description |
| --- | --- |
| `pnpm dev` | Start Next.js in development |
| `pnpm dev:all` | Run Next.js + local Inngest Dev Server |
| `pnpm dev:live` | Run Next.js + Inngest Dev Server + ngrok tunnel |
| `pnpm build` | Production build (does not require a live database) |
| `pnpm start` | Serve the production build |
| `pnpm lint` | ESLint |
| `pnpm test` | Run Vitest once |
| `pnpm test:watch` | Run Vitest in watch mode |
| `pnpm db:generate` | Generate SQL migrations from `src/db/schema.ts` |
| `pnpm db:migrate` | Apply migrations to `DATABASE_URL_UNPOOLED` |
| `pnpm db:push` | Push schema directly (development shortcut) |
| `pnpm db:studio` | Open Drizzle Studio |
