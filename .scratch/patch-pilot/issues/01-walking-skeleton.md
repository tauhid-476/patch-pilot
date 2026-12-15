# 01: Walking skeleton & local dev stack

**What to build:** The whole app boots locally from a single documented path. `docker compose up` starts Postgres with pgvector; `pnpm dev` starts the Next.js app; a health page queries the database and shows "connected"; Drizzle migrations apply the initial schema; the shadcn base is installed and Vitest runs. This is the walking skeleton every later slice stands on.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**TDD:** yes

- [ ] `docker compose up` starts pgvector/pg16 with the extension enabled
- [ ] Next.js App Router with TypeScript strict mode and Tailwind renders
- [ ] shadcn base is initialized and a sample component renders
- [ ] Drizzle connects and an initial migration runs on a fresh DB
- [ ] A health page/route queries Postgres and reports "connected" (fails gracefully if down)
- [ ] Vitest is configured and a sample test passes
- [ ] `.env.example` documents every variable needed to boot
- [ ] `pnpm dev` and `pnpm test` succeed from a clean checkout
