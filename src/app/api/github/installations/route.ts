import type { NextRequest } from "next/server";
import { getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import { logGitHubEvent } from "@/lib/github/log";
import {
  currentUserId,
  jsonError,
  jsonOk,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getRepoStore } from "@/lib/repos/repository";
import { listUserInstallations } from "@/lib/repos/service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const sync = request.nextUrl.searchParams.get("sync") === "1";
  const configured = isGitHubAppConfigured();

  try {
    const result = await listUserInstallations(getRepoStore(), userId, {
      sync: sync && configured,
      client: configured ? getGitHubAppClient() : undefined,
    });

    return jsonOk({
      configured,
      installations: result.installations,
      syncError: result.syncError,
    });
  } catch {
    logGitHubEvent("github.installations_list_failed");
    return jsonError("Could not load GitHub App installations.", 500);
  }
}
