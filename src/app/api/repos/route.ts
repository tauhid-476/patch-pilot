import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { getCredentialRepository } from "@/lib/credentials/repository";
import {
  EmbeddingsConfigurationError,
  EmbeddingsKeyError,
  EmbeddingsProviderError,
  getEmbeddingsClient,
} from "@/lib/embeddings/client";
import { GitHubApiError, getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import { logGitHubEvent } from "@/lib/github/log";
import { getChunkStore } from "@/lib/indexing/repository";
import { indexRepository } from "@/lib/indexing/service";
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
    const repoStore = getRepoStore();
    const githubClient = getGitHubAppClient();
    const repository = await connectRepository(
      repoStore,
      githubClient,
      userId,
      {
        installationId: body.installationId,
        githubRepoId: body.githubRepoId,
      },
    );

    try {
      const indexed = await indexRepository(
        {
          repoStore,
          chunkStore: getChunkStore(),
          githubClient,
          credRepo: getCredentialRepository(),
          prefRepo: getAiPreferencesRepository(),
          embeddingsClient: getEmbeddingsClient(),
        },
        { userId, repoId: repository.id },
      );
      return jsonOk(
        {
          repository: indexed.repository,
          indexingSummary: indexed.summary,
        },
        201,
      );
    } catch (indexError) {
      logGitHubEvent("repos.initial_index_failed", { repoId: repository.id });
      const indexingError =
        indexError instanceof GitHubApiError ||
        indexError instanceof EmbeddingsConfigurationError ||
        indexError instanceof EmbeddingsKeyError ||
        indexError instanceof EmbeddingsProviderError
          ? indexError.message
          : "Repository connected, but initial file indexing failed. Retry from the Repositories page.";
      return jsonOk(
        {
          repository: { ...repository, status: "failed" as const },
          indexingError,
        },
        201,
      );
    }
  } catch (error) {
    logGitHubEvent("repos.connect_failed");
    return mapRepoErrorResponse(error, "Could not connect repository.");
  }
}
