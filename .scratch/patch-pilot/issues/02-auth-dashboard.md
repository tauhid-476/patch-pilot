# 02: GitHub sign-in & protected dashboard shell

**What to build:** A visitor signs in with GitHub through Better-Auth, lands in a dashboard shell that only authenticated users can reach, and their user row is persisted. Signing out returns them to a public landing state. Every later protected page reuses this session.

**Blocked by:** 01 (Walking skeleton & local dev stack)

**Status:** ready-for-agent

**TDD:** yes

- [ ] GitHub OAuth sign-in completes and creates/updates a user row
- [ ] Session persists across refresh and is readable server-side
- [ ] Unauthenticated access to the dashboard redirects to sign-in
- [ ] Sign-out clears the session
- [ ] A test covers the protected-route guard
