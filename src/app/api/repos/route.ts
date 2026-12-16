import { getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import { logGitHubEvent } from "@/lib/github/log";
import {
  currentUserId,
  githubAppNotConfiguredResponse,
  jsonError,
  jsonOk,
  mapRepoErrorResponse,
  readJsonObject,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getRepoStore } from "@/lib/repos/repository";
import {
  connectRepository,
  listConnectedRepositories,
} from "@/lib/repos/service";

export const dynamic = "force-dynamic";

export async function GET() {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  try {
    const repositories = await listConnectedRepositories(
      getRepoStore(),
      userId,
    );
    return jsonOk({ repositories });
  } catch {
    logGitHubEvent("repos.list_failed");
    return jsonError("Could not load connected repositories.", 500);
  }
}

export async function POST(request: Request) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  if (!isGitHubAppConfigured()) {
    return githubAppNotConfiguredResponse();
  }

  const body = await readJsonObject(request);
  if (!body) {
    return jsonError("Request body must be a JSON object.", 400);
  }

  try {
    const repository = await connectRepository(
      getRepoStore(),
      getGitHubAppClient(),
      userId,
      {
        installationId: body.installationId,
        githubRepoId: body.githubRepoId,
      },
    );
    return jsonOk({ repository }, 201);
  } catch (error) {
    logGitHubEvent("repos.connect_failed");
    return mapRepoErrorResponse(error, "Could not connect repository.");
  }
}
