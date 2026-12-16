# 07: Webhooks + incremental re-index

**What to build:** A GitHub webhook endpoint verifies the HMAC signature, dedupes by deliveryId, and on a `push` to `main` enqueues an Inngest job that re-indexes only files whose sha256 changed. Unchanged files are skipped; deleted files are removed. This establishes the shared webhook/Inngest infrastructure later slices reuse.

**Blocked by:** 05 (AST-aware chunking), 06 (Embeddings + hybrid search)

**Status:** done

**TDD:** yes

- [x] Webhook rejects invalid HMAC and accepts valid ones
- [x] Duplicate deliveryIds are ignored (idempotent)
- [x] `push` to main triggers an Inngest re-index run
- [x] Only changed files are re-chunked/re-embedded; deleted files are removed
- [x] Repo status/lastIndexedCommit update after a run
- [x] Tests cover signature verification, dedupe, and hash-diff selection
