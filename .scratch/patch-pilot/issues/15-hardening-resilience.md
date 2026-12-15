# 15: Hardening & resilience

**What to build:** Every external call (GitHub, LLM, E2B, embeddings) has an explicit timeout and structured error logging; a secret-redaction pass is verified across prompts, logs, and saved sandbox output (including Neon connection strings); `.env.example` and setup docs are complete. All environments target Neon Postgres with pgvector: a dedicated Neon branch per environment (dev/preview/production), with pooled runtime and direct migration connections.

**Blocked by:** 12 (Post review comment to GitHub), 14 (1-Click Demo Mode)

**Status:** ready-for-agent

**TDD:** yes

- [ ] Every external call has an explicit timeout and fails with a structured error
- [ ] Structured logs are consistent and never contain secrets
- [ ] A redaction test proves keys/tokens/connection strings are stripped from prompts and sandbox logs
- [ ] `.env.example` lists every variable with safe defaults; setup docs are complete
- [ ] Neon branch workflow (dev/preview/production), pooled vs direct connection strings, and pgvector extension setup are documented and work with the same migrations
- [ ] Tests cover timeout handling and redaction
