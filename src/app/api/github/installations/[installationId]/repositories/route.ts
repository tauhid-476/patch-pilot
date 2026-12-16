import { getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import { logGitHubEvent } from "@/lib/github/log";
import {
  currentUserId,
  githubAppNotConfiguredResponse,
  jsonError,
  jsonOk,
  mapRepoErrorResponse,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getRepoStore } from "@/lib/repos/repository";
import {
  listAccessibleRepositories,
  parsePositiveInt,
} from "@/lib/repos/service";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ installationId: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const { installationId: rawId } = await context.params;
  const installationId = parsePositiveInt(rawId);
  if (!installationId) {
    return jsonError("Invalid installation id.", 400);
  }

  if (!isGitHubAppConfigured()) {
    return githubAppNotConfiguredResponse();
  }

  try {
    const result = await listAccessibleRepositories(
      getRepoStore(),
      getGitHubAppClient(),
      userId,
      installationId,
    );
    return jsonOk(result);
  } catch (error) {
    logGitHubEvent("github.installation_repos_failed", { installationId });
    return mapRepoErrorResponse(
      error,
      "Could not load repositories for this GitHub App installation.",
    );
  }
}
