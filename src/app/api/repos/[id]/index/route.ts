import { getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import { logGitHubEvent } from "@/lib/github/log";
import { getChunkStore } from "@/lib/indexing/repository";
import { indexRepository } from "@/lib/indexing/service";
import {
  currentUserId,
  githubAppNotConfiguredResponse,
  jsonOk,
  mapRepoErrorResponse,
  readJsonObject,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getRepoStore } from "@/lib/repos/repository";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  if (!isGitHubAppConfigured()) {
    return githubAppNotConfiguredResponse();
  }

  const { id } = await context.params;
  const body = await readJsonObject(request);
  const force = body?.force === true;

  try {
    const result = await indexRepository(
      {
        repoStore: getRepoStore(),
        chunkStore: getChunkStore(),
        githubClient: getGitHubAppClient(),
      },
      { userId, repoId: id, force },
    );

    return jsonOk(result);
  } catch (error) {
    logGitHubEvent("repos.index_failed", { repoId: id });
    return mapRepoErrorResponse(error, "Could not index repository.");
  }
}
