# 03: BYOK credentials vault

**What to build:** An authenticated user opens Settings and stores their own LLM key (OpenAI/Anthropic/Google), embeddings key, and E2B key. Keys are encrypted at rest, shown masked, and validated with a live "test connection" check. The server can decrypt a key to make a call, but the key is never returned to the browser or written to logs in plaintext. Demo Mode can later fall back to platform keys.

**Blocked by:** 02 (GitHub sign-in & protected dashboard shell)

**Status:** done

**TDD:** yes

- [x] A `user_credentials` table stores provider, encrypted value, fingerprint, status, and last-validated timestamp
- [x] Encryption uses a server master key; no plaintext key is persisted or logged
- [x] Settings UI adds/updates/removes a key per provider and shows masked state
- [x] "Test connection" performs a real lightweight call and records valid/invalid
- [x] Reading a key server-side decrypts correctly; the API never returns plaintext
- [x] Tests cover encrypt/decrypt round-trip, validation, and that responses are masked
- [x] Platform fallback keys are documented in `.env.example` and only used when a user has none (for demo)

## Comments

Implemented the BYOK credentials vault behind `/dashboard/settings`.

- **Schema & migration:** `user_credentials` in `src/db/schema.ts` (unique `(user_id, provider)`, cascade to `user`, `encrypted_value`, `fingerprint`, `hint`, `status`, `last_validated_at`). Migration: `drizzle/0002_flowery_aaron_stack.sql`.
- **Encryption:** `src/lib/credentials/crypto.ts` uses AES-256-GCM with a random 12-byte IV per write and a versioned `v1:<iv>:<tag>:<ciphertext>` payload. Ciphertext is bound to `${userId}:${provider}` with GCM AAD so it cannot be copied between rows. The fingerprint is an HMAC-SHA256 keyed by the master key (not a bare hash), and the master-key parser rejects non-canonical base64. The master key comes from `CREDENTIALS_ENCRYPTION_KEY` (32-byte base64 or 64-char hex; `openssl rand -base64 32`). Decryption failures collapse to one message, and modules never log key material.
- **Providers:** `src/lib/credentials/providers.ts` defines OpenAI, Anthropic, Google AI, Embeddings, and E2B. **Later tickets should call `resolveProviderCredential(repo, userId, provider, { allowPlatformFallback })`** (`src/lib/credentials/service.ts`) instead of reading env keys directly: it decrypts the user's key first. `PLATFORM_*` keys are used only when `allowPlatformFallback: true` (ticket 14 Demo Mode), so normal runs never silently bill the platform.
- **Validation:** `src/lib/credentials/validate.ts` makes real 8s-timeout calls: OpenAI/Anthropic model lists, Google `models/gemini-3.6-flash:countTokens` with the key in `x-goog-api-key` (never the URL), a `text-embedding-3-small` embedding request, and E2B sandbox list. `401/403` (and `400` for Google `API_KEY_INVALID`) is invalid, `429` is inconclusive (recorded invalid, not a false VALID), and network/5xx failures emit a structured sanitized `credential.validation_*` event.
- **API:** `GET/POST /api/settings/credentials`, `DELETE /api/settings/credentials/[provider]`, `POST /api/settings/credentials/[provider]/test`. All require a session, return `cache-control: no-store`, and return only `{ provider, status, maskedKey, lastValidatedAt, updatedAt }` — never plaintext, ciphertext, or the fingerprint. Saving upserts and resets status to `unvalidated`, so a replaced key cannot inherit a valid badge.
- **UI:** `/dashboard/settings` has a settings rail + five credential cards with masked state, status chips, store/replace, remove, and Test connection. Sidebar Settings is now active via `src/components/dashboard/sidebar-nav.tsx`; the dashboard BYOK metric counts stored keys.
- **Verification:** `pnpm test` (13 files, 66 tests), `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm build`, and live E2E smoke tests against Neon Postgres (`patch-pilot`), Better-Auth, and Gemini (`gemini-3.6-flash:countTokens`) all pass.
