# SPEC: PatchPilot — Automated Codebase Reviewer & Verified Bug-Fix Agent

## 1. Objective

Build a full-stack AI engineering platform that connects to GitHub repositories, indexes codebases using AST-aware chunking, reviews Pull Requests for bugs and security issues, and **deterministically verifies its own suggested fixes** inside an isolated E2B Firecracker microVM sandbox by applying the patch and running the repository's test suite before posting results.

## 2. Tech Stack (Strict)

- **Framework:** Next.js (App Router, TypeScript, strict mode), Tailwind CSS, Shadcn UI
- **Database & ORM:** Neon Postgres (Lakebase Postgres) with the `pgvector` extension + Drizzle ORM (pooled connection at runtime, direct connection for migrations)
- **Background Jobs / Orchestration:** Inngest (durable step functions, retries, concurrency limits)
- **AI / Agent Layer:** Vercel AI SDK (`ai` v7.x) using `ToolLoopAgent` / `generateText` with Zod `inputSchema`, `stopWhen` (`isStepCount`), and `prepareStep` for deterministic tool-calling settings
- **Code Execution Sandbox:** E2B (`e2b` TypeScript SDK) using `sandbox.commands.run()` (do NOT use the deprecated `sandbox.git` module)
- **Code Parsing:** `web-tree-sitter` (TypeScript/JavaScript and Python grammars)
- **GitHub Integration:** Octokit (`@octokit/app`, `@octokit/webhooks`)
- **Auth:** Better-Auth or Clerk (GitHub OAuth)
- **Testing:** Vitest for unit/integration tests

## 3. System Architecture & Core Pipelines

### Pipeline A: AST-Aware Repository Indexing (Inngest)

- Triggered when a user connects a repo or pushes to `main`.
- Clones/fetches repo files (ignoring `node_modules`, `dist`, `.git`, lockfiles, binaries).
- Parses supported files (`.ts`, `.tsx`, `.js`, `.py`) via `web-tree-sitter` into logical AST chunks (functions, classes, methods, exported blocks) with metadata: `filePath`, `symbolName`, `startLine`, `endLine`, `language`.
- Falls back to sliding-window line chunking for unsupported text files.
- Generates embeddings for each chunk and upserts into Neon Postgres (`code_chunks` table) with both a `vector(1536)` column (HNSW index) and a `tsvector` column (GIN index) for hybrid search.
- Supports incremental re-indexing: hash each file (`sha256`) and only re-chunk/re-embed modified files.

### Pipeline B: Hybrid RAG + PR Review Agent (Inngest)

- Triggered by GitHub `pull_request` (`opened`, `synchronize`) webhook (verify HMAC signature) OR via the Dashboard's **Demo Mode**.
- Fetches the PR diff and parses changed files/hunks.
- For each changed file, runs **Hybrid Search** (Reciprocal Rank Fusion combining `pgvector` cosine similarity + Postgres `ts_rank` BM25/full-text search) to pull relevant definitions, callers, and types from the indexed codebase.
- Runs an AI review step with strict Zod structured output returning:
  - `summary`: High-level PR overview
  - `findings[]`: `{ filePath, startLine, endLine, severity: 'critical'|'high'|'medium'|'low', category: 'bug'|'security'|'performance'|'architecture', title, explanation, suggestedPatch?: string }`
- Filters out low-confidence nitpicks; only persists actionable findings.

### Pipeline C: Sandbox Verification & Self-Correction Loop (E2B + Vercel AI SDK)

- For any finding marked `critical` or `high` with a fixable bug:
  1. Spins up an isolated E2B sandbox.
  2. Uses `sandbox.commands.run()` to shallow-clone the PR branch, install dependencies, and run the baseline test command (e.g., `npm test` or `pytest`) to record baseline status.
  3. Runs a `ToolLoopAgent` (capped at `isStepCount(5)`, `toolCallConcurrency: 1`) with tools:
     - `readFile(path)`
     - `applyPatch(path, content)`
     - `runTests(command)`
  4. If tests fail after applying the patch, the agent reads `stderr`/`stdout` and iterates (max 3 repair attempts).
  5. Marks the finding as `VERIFIED_PASS` (with exact unified diff + test output logs) or `VERIFICATION_FAILED`.
  6. Always destroys/kills the E2B sandbox in a `finally` block to prevent leaked compute.
- Posts a clean, formatted PR review comment to GitHub with inline suggestions and a **"Verified in E2B Sandbox"** badge for passing patches.

### Pipeline D: Dashboard & Interview Demo Mode (Next.js + Shadcn)

- **Repos Page:** Connect GitHub repos, view indexing status, chunk count, and trigger manual re-index.
- **Reviews List & Detail Page:**
  - Step-by-step execution timeline (Webhook -> RAG Context -> LLM Review -> E2B Sandbox -> Verified).
  - Side-by-side diff viewer showing the agent's verified patch and raw sandbox test logs.
  - Metrics bar: total latency, token usage, estimated LLM cost, and sandbox runtime per review.
- **1-Click Demo Mode:** Seed a small public test repository (with an intentional bug and a failing/passing Vitest suite) so anyone can trigger a full end-to-end review + E2B verification run from the UI without installing a GitHub App.

## 4. Database Schema (Drizzle ORM)

Define normalized tables in `src/db/schema.ts`:

- `repositories` (`id`, `userId`, `githubRepoId`, `owner`, `name`, `defaultBranch`, `lastIndexedCommit`, `status`, `createdAt`)
- `code_chunks` (`id`, `repoId`, `filePath`, `fileHash`, `symbolName`, `startLine`, `endLine`, `content`, `embedding` vector(1536), `fts` tsvector)
- `pr_reviews` (`id`, `repoId`, `prNumber`, `prTitle`, `commitSha`, `status`, `totalTokens`, `estimatedCostUsd`, `durationMs`, `createdAt`)
- `review_findings` (`id`, `reviewId`, `filePath`, `startLine`, `endLine`, `severity`, `category`, `title`, `explanation`, `proposedDiff`, `verificationStatus`, `sandboxLogs`, `attempts`)

## 5. Non-Functional Requirements & Guardrails

- **Idempotency:** Deduplicate GitHub webhooks by `deliveryId` + `commitSha`.
- **Security:** Never inject raw GitHub tokens into LLM prompts; pass credentials only to sandbox shell commands when cloning private repos, and redact secrets from saved `sandboxLogs`.
- **Resilience:** All external calls (GitHub, LLM, E2B) must have explicit timeouts and structured error logging.
- **Environment:** Provide a complete `.env.example` and documented Neon setup: a Neon project with `pgvector` enabled via the initial migration, `DATABASE_URL` (pooled) for runtime, and `DATABASE_URL_UNPOOLED` (direct) for migrations. Use Neon branches for local/preview databases; credentials stay in `.env` and are never committed.

## 6. Execution Instructions for the Agent

1. Do NOT implement everything at once.
2. First, break this SPEC into 8–10 ordered, self-contained vertical-slice tickets.
3. For each ticket, list: Goal, Files to create/modify, Acceptance Criteria, and whether TDD applies.
4. Wait for my approval before implementing Ticket 1.
