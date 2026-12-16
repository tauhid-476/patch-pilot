import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/session";

const NO_STORE = { "cache-control": "no-store" };

/** Authenticated user id for credential routes, or null. */
export async function currentUserId(): Promise<string | null> {
  const session = await getServerSession();
  return session?.user.id ?? null;
}

export function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: NO_STORE },
  );
}

export function jsonOk(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

export function unauthorizedResponse() {
  return jsonError("Unauthorized", 401);
}

export function vaultNotConfiguredResponse() {
  return jsonError(
    "Credential encryption is not configured. Set CREDENTIALS_ENCRYPTION_KEY and restart the server.",
    503,
  );
}

export async function readJsonObject(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return null;
    }
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}
