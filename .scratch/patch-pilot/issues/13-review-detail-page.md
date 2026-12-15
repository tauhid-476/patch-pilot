# 13: Review detail page

**What to build:** Clicking a review opens a detail page with a step-by-step timeline (Webhook → RAG Context → LLM Review → E2B Sandbox → Verified), a side-by-side diff viewer showing the verified patch, raw sandbox test logs, and a metrics bar (latency, tokens, estimated cost, sandbox runtime).

**Blocked by:** 11 (Verified fix loop), 12 (Post review comment to GitHub)

**Status:** ready-for-agent

**TDD:** light

- [ ] Detail page shows the ordered execution timeline with statuses
- [ ] Side-by-side diff viewer renders the verified patch
- [ ] Raw sandbox logs are viewable (and redacted)
- [ ] Metrics bar shows latency, tokens, cost, and sandbox runtime
- [ ] Empty/in-progress/failed states render sensibly
