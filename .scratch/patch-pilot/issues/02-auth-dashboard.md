# 02: GitHub sign-in & protected dashboard shell

**What to build:** A visitor signs in with GitHub through Better-Auth, lands in a dashboard shell that only authenticated users can reach, and their user row is persisted. Signing out returns them to a public landing state. Every later protected page reuses this session.

**Blocked by:** 01 (Walking skeleton & local dev stack)

**Status:** implemented (pending live Neon + GitHub OAuth smoke test with `.env` credentials)

**TDD:** yes

- [x] Better-Auth GitHub OAuth integration and Drizzle schema (`user`, `session`, `account`, `verification`) + migration ready (requires live `DATABASE_URL` + `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` in `.env` to complete an end-to-end GitHub login)
- [x] Session is readable server-side via `getServerSession()` / `requireServerSession()`
- [x] Unauthenticated access to `/dashboard` redirects to `/login` (both `src/proxy.ts` optimistic cookie check and `src/app/dashboard/layout.tsx` server session check)
- [x] Sign-out clears the Better-Auth session and returns to `/`
- [x] Tests cover the protected-route guard (`src/lib/session.test.ts`, `src/proxy.test.ts`), auth route fallback (`src/app/api/auth/[...all]/route.test.ts`), and Better-Auth schema (`src/db/schema.test.ts`)

## Comments

Implemented Better-Auth (`better-auth` v1.7.30) with the Drizzle Postgres adapter and Next.js integration:

- **Schema & Migration:** Added `user`, `session`, `account`, and `verification` tables to `src/db/schema.ts` and generated `drizzle/0001_clever_miss_america.sql`. Run `pnpm db:migrate` once `.env` points to Neon.
- **Auth Instance & Route Handler:** `src/lib/auth.ts` lazily initializes `betterAuth(...)` with `drizzleAdapter(getDb(), { provider: "pg", schema })`, GitHub OAuth, and `nextCookies()`. `src/app/api/auth/[...all]/route.ts` delegates `GET`/`POST` via `toNextJsHandler` and returns `503` if `DATABASE_URL` is missing.
- **Client & Login:** `src/lib/auth-client.ts` exports `authClient` (`better-auth/react`). `src/components/auth/login-form.tsx` initiates GitHub OAuth (`callbackURL: "/dashboard"`), surfacing missing-config or OAuth errors inline. `/login` redirects authenticated sessions to `/dashboard`.
- **Protected Dashboard Shell:** `src/proxy.ts` provides an optimistic cookie redirect for `/dashboard/:path*`, and `src/app/dashboard/layout.tsx` + `src/app/dashboard/page.tsx` enforce `requireServerSession()`. `src/components/dashboard/dashboard-shell.tsx` renders the Graphite cockpit sidebar, top breadcrumb bar, user card, and `SignOutButton` (`src/components/dashboard/sign-out-button.tsx`).
