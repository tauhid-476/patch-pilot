import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";

export type SessionData = NonNullable<
  Awaited<ReturnType<ReturnType<typeof getAuth>["api"]["getSession"]>>
>;

/**
 * Reads the current authenticated session from request headers on the server.
 * Fails closed (`null`) when `DATABASE_URL` is unset or lookup fails.
 */
export async function getServerSession(): Promise<SessionData | null> {
  if (!process.env.DATABASE_URL) {
    return null;
  }

  try {
    const headerStore = await headers();
    const session = await getAuth().api.getSession({
      headers: headerStore,
    });
    return session ?? null;
  } catch {
    return null;
  }
}

export type RequireSessionDeps = {
  readSession?: () => Promise<SessionData | null>;
  onUnauthenticated?: () => never;
};

/**
 * Enforces an authenticated session for protected server routes and layouts.
 * Redirects to `/login` when no valid session is present.
 */
export async function requireServerSession(
  deps: RequireSessionDeps = {},
): Promise<SessionData> {
  const readSession = deps.readSession ?? getServerSession;
  const onUnauthenticated =
    deps.onUnauthenticated ?? (() => redirect("/login"));

  const session = await readSession();
  if (!session) {
    return onUnauthenticated();
  }

  return session;
}
