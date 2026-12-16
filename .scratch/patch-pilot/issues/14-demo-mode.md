# 14: 1-Click Demo Mode

**What to build:** A seeded public test repo with an intentional bug and a Vitest suite (one failing, one passing) lets anyone click one button to run the full pipeline — review, sandbox verification — without installing a GitHub App or providing keys, using platform fallback keys. The verified result renders on the review detail page.

**Blocked by:** 11 (Verified fix loop), 13 (Review detail page)

**Status:** done

**TDD:** partial

- [x] Demo seed repo with intentional bug + Vitest suite is available
- [x] One click triggers the full pipeline using platform keys (no user keys, no GitHub App)
- [x] The run produces a verified finding and renders on the detail page
- [x] Demo is rate-limited/guarded so it can't be abused
- [x] Demo works when the user has no BYOK keys configured
- [x] Tests cover the demo entry path with external calls mocked
