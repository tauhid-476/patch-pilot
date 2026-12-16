# 04: Connect a repository

**What to build:** An authenticated user installs the platform GitHub App, sees the repos it can access, and connects one. The connected repo appears on the Repos page with a status. The GitHub App is platform-level (deployer registers once); users do not bring GitHub App credentials.

**Blocked by:** 02 (GitHub sign-in & protected dashboard shell)

**Status:** done

**TDD:** partial

- [x] GitHub App install flow completes and returns accessible repos
- [x] Connecting a repo writes a `repositories` row (owner, name, default branch, status)
- [x] Repos page lists connected repos with status and an empty state
- [x] Disconnect removes the repo and its derived data
- [x] Octokit calls are mocked in tests; failure states render an error

## Comments

Implemented the platform GitHub App installation flow, repository connection/disconnection APIs, and the `/dashboard/repos` management page:

- **Schema & Migration:** Added `github_installations` (user-scoped installations with `cascade` delete to `user`) and nullable `repositories.installation_id` in `src/db/schema.ts`. Generated `drizzle/0003_famous_darkstar.sql` and applied it to Neon Postgres.
- **GitHub App Client & State:** Installed `@octokit/app` (`src/lib/github/client.ts`) with 10s timeouts, PEM `\n` normalization (`src/lib/github/config.ts`), sanitized event logging (`src/lib/github/log.ts`), and HMAC-signed short-lived `pp_gh_install_pending` state cookies (`src/lib/github/install-state.ts`) to bind organization/user installs to the initiating session.
- **Repository Service & APIs:** Built `src/lib/repos/repository.ts` and `src/lib/repos/service.ts` with route handlers under `src/app/api/github/install`, `src/app/api/github/install/callback`, `src/app/api/github/installations`, `src/app/api/github/installations/[installationId]/repositories`, `src/app/api/repos`, and `src/app/api/repos/[id]`. Connecting validates installation ownership and fetches authoritative repo metadata (`owner`, `name`, `defaultBranch`, `githubRepoId`) from Octokit, storing `status: "pending"`. Disconnecting deletes the `repositories` row, cascading to `code_chunks`, `pr_reviews`, and `review_findings`.
- **Dashboard & Repos UI:** Activated `Repositories` in `src/components/dashboard/sidebar-nav.tsx`, wired live connected repo counts on `src/app/dashboard/page.tsx`, and built `src/app/dashboard/repos/page.tsx` + `src/components/repos/repos-manager.tsx` using shadcn `Table`, `Badge`, `Button`, `Empty`, `Alert`, `AlertDialog`, `Input`, and `NativeSelect` with explicit error/retry banners.
- **Verification:** `pnpm test` (23 files, 111 tests with Octokit mocked), `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm build`, and a live Neon Postgres cascade-delete verification all pass.
