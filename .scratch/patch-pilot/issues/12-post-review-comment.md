# 12: Post review comment to GitHub

**What to build:** After verification, the app posts a clean, formatted PR review comment with inline suggestions and a "Verified in E2B Sandbox" badge for passing patches. The GitHub token is passed only to Octokit, never to prompts or logs.

**Blocked by:** 11 (Verified fix loop)

**Status:** ready-for-agent

**TDD:** partial

- [ ] A formatted review comment is posted to the PR
- [ ] Passing patches carry the "Verified in E2B Sandbox" badge; failing ones are labeled clearly
- [ ] Inline suggestions render correctly
- [ ] GitHub token is never sent to the LLM or written to logs
- [ ] Posting failure is logged and does not corrupt review state
- [ ] Tests cover comment formatting and the token-safety assertion
