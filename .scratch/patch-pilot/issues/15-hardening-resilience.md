# 15: Hardening & resilience

**What to build:** Every external call (GitHub, LLM, E2B, embeddings) has an explicit timeout and structured error logging; a secret-redaction pass is verified across prompts, logs, and saved sandbox output; `.env.example` and setup docs are complete. Production can target a managed Postgres with pgvector (e.g. Neon) while local stays on the docker image.

**Blocked by:** 12 (Post review comment to GitHub), 14 (1-Click Demo Mode)

**Status:** ready-for-agent

**TDD:** yes

- [ ] Every external call has an explicit timeout and fails with a structured error
- [ ] Structured logs are consistent and never contain secrets
- [ ] A redaction test proves keys/tokens are stripped from prompts and sandbox logs
- [ ] `.env.example` lists every variable with safe defaults; setup docs are complete
- [ ] Production DB target (Neon/pgvector) is documented and works with the same migrations
- [ ] Tests cover timeout handling and redaction
