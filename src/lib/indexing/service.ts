import type { AiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import {
  EmbeddingProviderSwitchError,
  getAiPreferences,
  resolveActiveEmbeddingConfig,
} from "@/lib/credentials/preferences-service";
import {
  getDefaultEmbeddingModel,
  getEmbeddingSpec,
  isEmbeddingProvider,
  type EmbeddingProvider,
} from "@/lib/credentials/providers";
import type { CredentialRepository } from "@/lib/credentials/repository";
import {
  EmbeddingsConfigurationError,
  formatChunkForEmbedding,
  missingEmbeddingsKeyMessage,
  type EmbeddingsClient,
} from "@/lib/embeddings/client";
import type { GitHubAppClient } from "@/lib/github/client";
import { logGitHubEvent } from "@/lib/github/log";
import type { RepoStore } from "@/lib/repos/repository";
import {
  RepositoryNotFoundError,
  RepositoryValidationError,
  isValidUuid,
  toPublicRepository,
  type PublicRepository,
} from "@/lib/repos/service";
import { chunkFile, chunkLineWindow, type CodeChunkDraft } from "./chunker";
import { detectLanguage } from "./filter";
import type {
  ChunkStore,
  CodeChunkInsert,
  RepoChunkFileSummary,
  RepoChunkQuery,
  RepositoryEmbeddingMeta,
  StoredCodeChunk,
} from "./repository";

export type IndexRunSummary = {
  filesTotal: number;
  filesProcessed: number;
  filesSkipped: number;
  filesRemoved: number;
  chunksWritten: number;
  totalChunks: number;
  commitSha: string | null;
  truncated: boolean;
  embeddingProvider: EmbeddingProvider | null;
  embeddingModel: string | null;
};

export type IndexRepositoryResult = {
  repository: PublicRepository;
  summary: IndexRunSummary;
};

export type RepoChunksResponse = {
  repository: PublicRepository;
  files: RepoChunkFileSummary[];
  chunks: StoredCodeChunk[];
  total: number;
};

export type IndexRepositoryDeps = {
  repoStore: RepoStore;
  chunkStore: ChunkStore;
  githubClient: GitHubAppClient;
  credRepo?: CredentialRepository;
  prefRepo?: AiPreferencesRepository;
  embeddingsClient?: EmbeddingsClient;
  allowPlatformFallback?: boolean;
};

export async function indexRepository(
  deps: IndexRepositoryDeps,
  input: {
    userId: string;
    repoId: string;
    force?: boolean;
    embeddingProvider?: unknown;
  },
): Promise<IndexRepositoryResult> {
  if (!isValidUuid(input.repoId)) {
    throw new RepositoryValidationError("Invalid repository id.");
  }

  if (
    input.embeddingProvider !== undefined &&
    !isEmbeddingProvider(input.embeddingProvider)
  ) {
    throw new RepositoryValidationError("Unsupported embedding provider.");
  }

  const repo = await deps.repoStore.findRepositoryById(
    input.userId,
    input.repoId,
  );
  if (!repo) {
    throw new RepositoryNotFoundError("Repository not found.");
  }

  if (!repo.installationId) {
    throw new RepositoryValidationError(
      "Repository is not linked to a GitHub App installation.",
    );
  }

  const hasEmbeddingsPipeline = Boolean(
    deps.credRepo && deps.prefRepo && deps.embeddingsClient,
  );

  let targetProvider: EmbeddingProvider | null = null;
  let embeddingApiKey: string | null = null;

  if (hasEmbeddingsPipeline) {
    targetProvider = input.embeddingProvider
      ? (input.embeddingProvider as EmbeddingProvider)
      : (await getAiPreferences(deps.prefRepo!, input.userId))
          .embeddingProvider;

    if (
      repo.embeddingProvider !== null &&
      repo.embeddingProvider !== targetProvider &&
      !input.force
    ) {
      const currentSpec = getEmbeddingSpec(repo.embeddingProvider);
      const targetSpec = getEmbeddingSpec(targetProvider);
      throw new EmbeddingProviderSwitchError(
        `${repo.owner}/${repo.name} is locked to ${currentSpec.providerLabel} (${repo.embeddingModel ?? currentSpec.model}). Run a full re-index to switch to ${targetSpec.providerLabel} (${targetSpec.model}) so vector spaces are never mixed.`,
        [
          {
            id: repo.id,
            fullName: `${repo.owner}/${repo.name}`,
            embeddingProvider: repo.embeddingProvider,
            embeddingModel: repo.embeddingModel,
          },
        ],
      );
    }

    const resolvedConfig = await resolveActiveEmbeddingConfig(
      deps.credRepo!,
      deps.prefRepo!,
      input.userId,
      {
        overrideProvider: targetProvider,
        allowPlatformFallback: deps.allowPlatformFallback,
      },
    );

    if (!resolvedConfig.apiKey) {
      throw new EmbeddingsConfigurationError(
        missingEmbeddingsKeyMessage(targetProvider),
      );
    }
    embeddingApiKey = resolvedConfig.apiKey;
  }

  await deps.chunkStore.setRepositoryIndexingStatus(repo.id, "indexing");

  try {
    const snapshot = await deps.githubClient.fetchRepositoryFiles({
      installationId: repo.installationId,
      owner: repo.owner,
      repo: repo.name,
      branch: repo.defaultBranch,
    });

    const existingHashes = await deps.chunkStore.listFileHashesByRepo(repo.id);
    const missingEmbeddingPaths = hasEmbeddingsPipeline
      ? new Set((await deps.chunkStore.listFilesMissingEmbeddings?.(repo.id)) ?? [])
      : new Set<string>();
    const currentPaths = new Set(snapshot.files.map((file) => file.path));

    const removedFiles: string[] = [];
    for (const existingPath of existingHashes.keys()) {
      if (!currentPaths.has(existingPath)) {
        removedFiles.push(existingPath);
      }
    }

    const filesToChunk = input.force
      ? snapshot.files
      : snapshot.files.filter(
          (file) =>
            existingHashes.get(file.path) !== file.sha256 ||
            missingEmbeddingPaths.has(file.path),
        );

    const filesSkipped = snapshot.files.length - filesToChunk.length;

    const pathsToDelete = [
      ...removedFiles,
      ...filesToChunk
        .filter((file) => existingHashes.has(file.path))
        .map((file) => file.path),
    ];

    const allChunks: CodeChunkDraft[] = [];
    for (const file of filesToChunk) {
      try {
        const chunks = await chunkFile({
          filePath: file.path,
          content: file.content,
          fileHash: file.sha256,
        });
        allChunks.push(...chunks);
      } catch {
        logGitHubEvent("indexing.ast_fallback", { filePath: file.path });
        allChunks.push(
          ...chunkLineWindow({
            filePath: file.path,
            fileHash: file.sha256,
            language: detectLanguage(file.path),
            content: file.content,
          }),
        );
      }
    }

    let chunksToInsert: CodeChunkInsert[] = allChunks;
    let embeddingMeta: RepositoryEmbeddingMeta | undefined;

    if (hasEmbeddingsPipeline && targetProvider && embeddingApiKey) {
      if (allChunks.length > 0) {
        const texts = allChunks.map((chunk) =>
          formatChunkForEmbedding(chunk, targetProvider),
        );
        const vectors = await deps.embeddingsClient!.embedTexts({
          provider: targetProvider,
          apiKey: embeddingApiKey,
          texts,
          taskType: "RETRIEVAL_DOCUMENT",
        });

        chunksToInsert = allChunks.map((chunk, idx) => ({
          ...chunk,
          embedding: vectors[idx]!,
        }));
        embeddingMeta = {
          embeddingProvider: targetProvider,
          embeddingModel: getDefaultEmbeddingModel(targetProvider),
        };
      } else if (input.force && snapshot.files.length === 0) {
        embeddingMeta = {
          embeddingProvider: null,
          embeddingModel: null,
        };
      }
    }

    if (input.force && deps.chunkStore.deleteAllChunksForRepo) {
      await deps.chunkStore.deleteAllChunksForRepo(repo.id);
    } else if (pathsToDelete.length > 0) {
      await deps.chunkStore.deleteChunksForFiles(repo.id, pathsToDelete);
    }

    if (chunksToInsert.length > 0) {
      await deps.chunkStore.insertChunks(repo.id, chunksToInsert);
    }

    await deps.chunkStore.setRepositoryIndexingStatus(
      repo.id,
      "indexed",
      snapshot.commitSha,
      embeddingMeta,
    );

    const totalChunks = await deps.chunkStore.countChunksByRepo(repo.id);
    const resolvedEmbeddingProvider =
      embeddingMeta !== undefined
        ? embeddingMeta.embeddingProvider
        : repo.embeddingProvider;
    const resolvedEmbeddingModel =
      embeddingMeta !== undefined
        ? embeddingMeta.embeddingModel
        : repo.embeddingModel;

    const updatedRepo =
      (await deps.repoStore.findRepositoryById(input.userId, repo.id)) ?? {
        ...repo,
        status: "indexed" as const,
        lastIndexedCommit: snapshot.commitSha,
        embeddingProvider: resolvedEmbeddingProvider,
        embeddingModel: resolvedEmbeddingModel,
        chunkCount: totalChunks,
      };

    return {
      repository: {
        ...toPublicRepository(updatedRepo),
        chunkCount: totalChunks,
      },
      summary: {
        filesTotal: snapshot.files.length,
        filesProcessed: filesToChunk.length,
        filesSkipped,
        filesRemoved: removedFiles.length,
        chunksWritten: chunksToInsert.length,
        totalChunks,
        commitSha: snapshot.commitSha,
        truncated: snapshot.truncated,
        embeddingProvider: updatedRepo.embeddingProvider ?? null,
        embeddingModel: updatedRepo.embeddingModel ?? null,
      },
    };
  } catch (error) {
    await deps.chunkStore
      .setRepositoryIndexingStatus(repo.id, "failed")
      .catch(() => {});
    throw error;
  }
}

export async function getRepositoryChunks(
  deps: { repoStore: RepoStore; chunkStore: ChunkStore },
  input: { userId: string; repoId: string } & RepoChunkQuery,
): Promise<RepoChunksResponse> {
  if (!isValidUuid(input.repoId)) {
    throw new RepositoryValidationError("Invalid repository id.");
  }

  const repo = await deps.repoStore.findRepositoryById(
    input.userId,
    input.repoId,
  );
  if (!repo) {
    throw new RepositoryNotFoundError("Repository not found.");
  }

  const [files, chunkPage, totalRepoChunks] = await Promise.all([
    deps.chunkStore.listRepoChunkFiles(repo.id),
    deps.chunkStore.queryRepoChunks(repo.id, {
      q: input.q,
      language: input.language,
      filePath: input.filePath,
      limit: input.limit,
      offset: input.offset,
    }),
    deps.chunkStore.countChunksByRepo(repo.id),
  ]);

  return {
    repository: {
      ...toPublicRepository(repo),
      chunkCount: totalRepoChunks,
    },
    files,
    chunks: chunkPage.chunks,
    total: chunkPage.total,
  };
}
