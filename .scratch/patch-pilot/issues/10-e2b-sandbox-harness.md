# 10: E2B sandbox harness (baseline)

**What to build:** Given a repo + branch, the app spins up an E2B sandbox, shallow-clones the branch, installs dependencies, runs the baseline test command, and captures status/logs. The sandbox is always torn down in a finally block. A "sandbox smoke test" action proves the harness end to end. Uses the user's BYOK E2B key.

**Blocked by:** 03 (BYOK credentials vault), 04 (Connect a repository)

**Status:** ready-for-agent

**TDD:** partial

- [ ] Sandbox is created with the user's E2B key
- [ ] Branch is shallow-cloned and deps installed via `sandbox.commands.run()`
- [ ] Baseline test command runs and its status + logs are captured
- [ ] Sandbox is killed in a finally block even on error
- [ ] A smoke-test action shows baseline result and teardown
- [ ] Tests mock E2B; no live key needed in CI
