# 03: BYOK credentials vault

**What to build:** An authenticated user opens Settings and stores their own LLM key (OpenAI/Anthropic/Google), embeddings key, and E2B key. Keys are encrypted at rest, shown masked, and validated with a live "test connection" check. The server can decrypt a key to make a call, but the key is never returned to the browser or written to logs in plaintext. Demo Mode can later fall back to platform keys.

**Blocked by:** 02 (GitHub sign-in & protected dashboard shell)

**Status:** ready-for-agent

**TDD:** yes

- [ ] A `user_credentials` table stores provider, encrypted value, fingerprint, status, and last-validated timestamp
- [ ] Encryption uses a server master key; no plaintext key is persisted or logged
- [ ] Settings UI adds/updates/removes a key per provider and shows masked state
- [ ] "Test connection" performs a real lightweight call and records valid/invalid
- [ ] Reading a key server-side decrypts correctly; the API never returns plaintext
- [ ] Tests cover encrypt/decrypt round-trip, validation, and that responses are masked
- [ ] Platform fallback keys are documented in `.env.example` and only used when a user has none (for demo)
