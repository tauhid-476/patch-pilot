import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { getDb, schema } from "@/db";

export function isGitHubOAuthConfigured(): boolean {
  return Boolean(
    process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET,
  );
}

export function getAuthConfigStatus() {
  return {
    databaseConfigured: Boolean(process.env.DATABASE_URL),
    secretConfigured: Boolean(process.env.BETTER_AUTH_SECRET),
    githubConfigured: isGitHubOAuthConfigured(),
  };
}

function createAuthInstance() {
  const db = getDb();
  const baseURL = process.env.BETTER_AUTH_URL || "http://localhost:3000";

  return betterAuth({
    baseURL,
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema,
    }),
    session: {
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60,
      },
    },
    socialProviders: {
      github: {
        clientId: process.env.GITHUB_CLIENT_ID ?? "",
        clientSecret: process.env.GITHUB_CLIENT_SECRET ?? "",
      },
    },
    plugins: [nextCookies()],
  });
}

export type AuthInstance = ReturnType<typeof createAuthInstance>;

type AuthGlobal = {
  patchpilotAuth?: AuthInstance;
};

const globalForAuth = globalThis as unknown as AuthGlobal;

/**
 * Returns a lazily-created Better-Auth instance backed by Drizzle + Neon.
 * Lazily initialized so `next build` and unit tests can import modules without
 * requiring a live `DATABASE_URL`.
 */
export function getAuth(): AuthInstance {
  if (!globalForAuth.patchpilotAuth) {
    globalForAuth.patchpilotAuth = createAuthInstance();
  }
  return globalForAuth.patchpilotAuth;
}

export function resetAuthForTests(): void {
  globalForAuth.patchpilotAuth = undefined;
}
