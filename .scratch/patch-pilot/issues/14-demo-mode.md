# 14: 1-Click Demo Mode

**What to build:** A seeded public test repo with an intentional bug and a Vitest suite (one failing, one passing) lets anyone click one button to run the full pipeline — review, sandbox verification — without installing a GitHub App or providing keys, using platform fallback keys. The verified result renders on the review detail page.

**Blocked by:** 11 (Verified fix loop), 13 (Review detail page)

**Status:** ready-for-agent

**TDD:** partial

- [ ] Demo seed repo with intentional bug + Vitest suite is available
- [ ] One click triggers the full pipeline using platform keys (no user keys, no GitHub App)
- [ ] The run produces a verified finding and renders on the detail page
- [ ] Demo is rate-limited/guarded so it can't be abused
- [ ] Demo works when the user has no BYOK keys configured
- [ ] Tests cover the demo entry path with external calls mocked
