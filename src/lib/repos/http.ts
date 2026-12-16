import { NextResponse } from "next/server";
import { GitHubApiError } from "@/lib/github/client";
import { GitHubAppNotConfiguredError } from "@/lib/github/config";
import {
  InstallationAccessError,
  RepositoryConflictError,
  RepositoryNotFoundError,
  RepositoryValidationError,
} from "@/lib/repos/service";
import { getServerSession } from "@/lib/session";

const NO_STORE = { "cache-control": "no-store" };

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

export function githubAppNotConfiguredResponse() {
  return jsonError(
    "GitHub App is not configured on this server. Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY.",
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

export function mapRepoErrorResponse(error: unknown, fallbackMessage: string) {
  if (error instanceof GitHubAppNotConfiguredError) {
    return githubAppNotConfiguredResponse();
  }
  if (error instanceof RepositoryValidationError) {
    return jsonError(error.message, 400);
  }
  if (error instanceof InstallationAccessError) {
    return jsonError(error.message, 403);
  }
  if (error instanceof RepositoryNotFoundError) {
    return jsonError(error.message, 404);
  }
  if (error instanceof RepositoryConflictError) {
    return jsonError(error.message, 409);
  }
  if (error instanceof GitHubApiError) {
    return jsonError(error.message, error.status);
  }
  return jsonError(fallbackMessage, 500);
}
