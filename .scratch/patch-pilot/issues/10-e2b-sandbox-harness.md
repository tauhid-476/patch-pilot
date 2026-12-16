# 10: E2B sandbox harness (baseline)

**What to build:** Given a repo + branch, the app spins up an E2B sandbox, shallow-clones the branch, installs dependencies, runs the baseline test command, and captures status/logs. The sandbox is always torn down in a finally block. A "sandbox smoke test" action proves the harness end to end. Uses the user's BYOK E2B key.

**Blocked by:** 03 (BYOK credentials vault), 04 (Connect a repository)

**Status:** done

**TDD:** partial

- [x] Sandbox is created with the user's E2B key
- [x] Branch is shallow-cloned and deps installed via `sandbox.commands.run()`
- [x] Baseline test command runs and its status + logs are captured
- [x] Sandbox is killed in a finally block even on error
- [x] A smoke-test action shows baseline result and teardown
- [x] Tests mock E2B; no live key needed in CI

## Comments

Implemented the E2B sandbox baseline harness, API endpoint, and Repositories UI smoke-test panel:

- **E2B SDK & Client Adapter:** Installed `e2b` (`2.68.0`) and built `src/lib/sandbox/client.ts` (`createE2bSandboxClient`) passing the resolved API key explicitly to `Sandbox.create(...)`, catching `CommandExitError` so non-zero test exit codes return structured `{ exitCode, stdout, stderr }` results, and mapping auth/rate-limit/timeout errors.
- **Harness & Secret Redaction:** Built `src/lib/sandbox/redact.ts` and `src/lib/sandbox/harness.ts` (`withE2bSandbox`, `prepareSandboxRepository`, `runSandboxTestCommand`, `runSandboxBaseline`). Uses `resolveProviderCredential(credRepo, userId, "e2b")` for the user's BYOK E2B key, optionally mints a short-lived GitHub App installation token (`createInstallationToken` in `src/lib/github/client.ts`) passed via `envs: { GITHUB_TOKEN }` to `sandbox.commands.run()` (`git clone --depth 1`), auto-detects or accepts install/test commands, strips ANSI sequences and redacts secrets from logs, and always kills the sandbox in a `finally` block.
- **API & UI:** Added `POST /api/repos/[id]/sandbox-smoke-test` (`src/app/api/repos/[id]/sandbox-smoke-test/route.ts`) and `SandboxSmokeTestPanel` (`src/components/repos/sandbox-smoke-test-panel.tsx`) wired into `/dashboard/repos` (`src/components/repos/repos-manager.tsx`, `src/app/dashboard/repos/page.tsx`).
- **Verification:** `pnpm test` (53 files, 231 tests), `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm build`, and a live E2B smoke test against `lukeed/clsx` (`master`) all passed.
