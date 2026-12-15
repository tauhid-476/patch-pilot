# 09: AI review agent (RAG → structured findings)

**What to build:** The review agent pulls hybrid-search context for each changed file and returns strict Zod-structured output: a summary plus findings with filePath, line range, severity, category, title, explanation, and optional suggested patch. Low-confidence nitpicks are filtered out; only actionable findings are persisted. Token usage and estimated cost are recorded on the review. The agent uses the user's BYOK LLM key.

**Blocked by:** 06 (Embeddings + hybrid search), 08 (PR webhook → diff parse → review record); also 03 (BYOK credentials vault) for the key

**Status:** ready-for-agent

**TDD:** partial

- [ ] Agent retrieves hybrid-search context per changed file
- [ ] Output validates against the Zod findings schema
- [ ] Low-confidence/nit findings are filtered before persistence
- [ ] Findings persist with severity/category and link to the review
- [ ] totalTokens and estimatedCostUsd are stored on the review
- [ ] Missing LLM key fails with a clear message, not a crash
- [ ] Tests cover schema validation and the nitpick filter
