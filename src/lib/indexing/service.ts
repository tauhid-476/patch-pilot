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
  RepoChunkFileSummary,
  RepoChunkQuery,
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

export async function indexRepository(
  deps: {
    repoStore: RepoStore;
    chunkStore: ChunkStore;
    githubClient: GitHubAppClient;
  },
  input: { userId: string; repoId: string; force?: boolean },
): Promise<IndexRepositoryResult> {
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

  if (!repo.installationId) {
    throw new RepositoryValidationError(
      "Repository is not linked to a GitHub App installation.",
    );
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
          (file) => existingHashes.get(file.path) !== file.sha256,
        );

    const filesSkipped = snapshot.files.length - filesToChunk.length;

    const pathsToDelete = [
      ...removedFiles,
      ...filesToChunk
        .filter((file) => existingHashes.has(file.path))
        .map((file) => file.path),
    ];

    if (pathsToDelete.length > 0) {
      await deps.chunkStore.deleteChunksForFiles(repo.id, pathsToDelete);
    }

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

    if (allChunks.length > 0) {
      await deps.chunkStore.insertChunks(repo.id, allChunks);
    }

    await deps.chunkStore.setRepositoryIndexingStatus(
      repo.id,
      "indexed",
      snapshot.commitSha,
    );

    const totalChunks = await deps.chunkStore.countChunksByRepo(repo.id);
    const updatedRepo =
      (await deps.repoStore.findRepositoryById(input.userId, repo.id)) ?? {
        ...repo,
        status: "indexed" as const,
        lastIndexedCommit: snapshot.commitSha,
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
        chunksWritten: allChunks.length,
        totalChunks,
        commitSha: snapshot.commitSha,
        truncated: snapshot.truncated,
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
