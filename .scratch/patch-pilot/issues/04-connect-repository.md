# 04: Connect a repository

**What to build:** An authenticated user installs the platform GitHub App, sees the repos it can access, and connects one. The connected repo appears on the Repos page with a status. The GitHub App is platform-level (deployer registers once); users do not bring GitHub App credentials.

**Blocked by:** 02 (GitHub sign-in & protected dashboard shell)

**Status:** ready-for-agent

**TDD:** partial

- [ ] GitHub App install flow completes and returns accessible repos
- [ ] Connecting a repo writes a `repositories` row (owner, name, default branch, status)
- [ ] Repos page lists connected repos with status and an empty state
- [ ] Disconnect removes the repo and its derived data
- [ ] Octokit calls are mocked in tests; failure states render an error
