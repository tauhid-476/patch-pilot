import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { getCredentialRepository } from "@/lib/credentials/repository";
import { seedDemoRepositoryChunks } from "@/lib/demo/service";
import { getEmbeddingsClient } from "@/lib/embeddings/client";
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
import { isValidUuid, toPublicRepository } from "@/lib/repos/service";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const { id } = await context.params;
  const repoStore = getRepoStore();
  const targetRepo =
    isValidUuid(id) && repoStore?.findRepositoryById
      ? await repoStore.findRepositoryById(userId, id)
      : null;

  if (!targetRepo?.isDemo && !isGitHubAppConfigured()) {
    return githubAppNotConfiguredResponse();
  }

  const body = await readJsonObject(request);
  const force = body?.force === true;
  const embeddingProvider = body?.embeddingProvider;

  try {
    if (targetRepo?.isDemo) {
      const chunkStore = getChunkStore();
      const summary = await seedDemoRepositoryChunks(
        {
          chunkStore,
          credRepo: getCredentialRepository(),
          prefRepo: getAiPreferencesRepository(),
          embeddingsClient: getEmbeddingsClient(),
        },
        targetRepo,
        { force },
      );
      const updated = (await repoStore.findRepositoryById(userId, targetRepo.id)) ?? targetRepo;
      return jsonOk({
        repository: toPublicRepository(updated),
        summary: {
          filesTotal: 5,
          filesProcessed: 5,
          filesSkipped: 0,
          filesRemoved: 0,
          chunksWritten: summary.chunksWritten,
          totalChunks: updated.chunkCount,
          commitSha: updated.lastIndexedCommit,
          truncated: false,
          embeddingProvider: updated.embeddingProvider,
          embeddingModel: updated.embeddingModel,
        },
      });
    }

    const result = await indexRepository(
      {
        repoStore,
        chunkStore: getChunkStore(),
        githubClient: getGitHubAppClient(),
        credRepo: getCredentialRepository(),
        prefRepo: getAiPreferencesRepository(),
        embeddingsClient: getEmbeddingsClient(),
      },
      {
        userId,
        repoId: id,
        force,
        ...(embeddingProvider !== undefined ? { embeddingProvider } : {}),
      },
    );

    return jsonOk(result);
  } catch (error) {
    logGitHubEvent("repos.index_failed", { repoId: id });
    return mapRepoErrorResponse(error, "Could not index repository.");
  }
}
