# 11: Verified fix loop (self-correction)

**What to build:** For critical/high findings with a fixable bug, a ToolLoopAgent (isStepCount(5), toolCallConcurrency 1) uses readFile, applyPatch, and runTests inside the sandbox. If tests fail after a patch, it reads stderr/stdout and repairs up to 3 times. The finding is marked VERIFIED_PASS with the exact unified diff + test logs, or VERIFICATION_FAILED. Secrets are redacted from saved logs.

**Blocked by:** 09 (AI review agent), 10 (E2B sandbox harness)

**Status:** ready-for-agent

**TDD:** partial

- [ ] Only critical/high fixable findings enter the loop
- [ ] Agent tools readFile/applyPatch/runTests work inside the sandbox
- [ ] Step cap is enforced (isStepCount(5)) and tool calls run serially
- [ ] Up to 3 repair attempts occur on failing tests
- [ ] Result is VERIFIED_PASS with unified diff + logs, or VERIFICATION_FAILED
- [ ] Sandbox is always torn down; secrets are redacted from logs
- [ ] Tests mock the agent/tools and cover pass, fail, and retry paths
