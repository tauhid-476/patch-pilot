import { NonRetriableError } from "inngest";
import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { EmbeddingProviderSwitchError } from "@/lib/credentials/preferences-service";
import { getCredentialRepository } from "@/lib/credentials/repository";
import {
  EmbeddingsConfigurationError,
  EmbeddingsKeyError,
  getEmbeddingsClient,
} from "@/lib/embeddings/client";
import { GitHubApiError, getGitHubAppClient } from "@/lib/github/client";
import { getChunkStore } from "@/lib/indexing/repository";
import {
  indexRepository,
  type IndexRepositoryDeps,
  type IndexRunSummary,
} from "@/lib/indexing/service";
import { inngest } from "@/lib/inngest/client";
import {
  githubRepoPushEvent,
  type GitHubRepoPushEventData,
} from "@/lib/inngest/events";
import { getRepoStore } from "@/lib/repos/repository";
import {
  RepositoryNotFoundError,
  RepositoryValidationError,
} from "@/lib/repos/service";

export type StepRunnerLike = {
  run<T>(id: string, fn: () => Promise<T> | T): Promise<T>;
};

export type LoggerLike = {
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
  debug: (message: string, meta?: Record<string, unknown>) => void;
};

export type ReindexOnPushResult =
  | {
      status: "skipped";
      reason: "repository_not_found" | "missing_installation";
    }
  | {
      status: "indexed";
      summary: IndexRunSummary;
      repository: {
        id: string;
        status: string;
        lastIndexedCommit: string | null;
        chunkCount: number;
      };
    };

function isPermanentReindexError(error: unknown): boolean {
  if (
    error instanceof RepositoryValidationError ||
    error instanceof RepositoryNotFoundError ||
    error instanceof EmbeddingProviderSwitchError ||
    error instanceof EmbeddingsConfigurationError ||
    error instanceof EmbeddingsKeyError
  ) {
    return true;
  }

  if (
    error instanceof GitHubApiError &&
    (error.status === 401 || error.status === 403 || error.status === 404)
  ) {
    return true;
  }

  return false;
}

export async function executeReindexRepositoryOnPush(
  deps: IndexRepositoryDeps,
  ctx: {
    event: { name: string; data: GitHubRepoPushEventData };
    step: StepRunnerLike;
    logger?: LoggerLike;
  },
): Promise<ReindexOnPushResult> {
  const repoMeta = await ctx.step.run("load-repository", async () => {
    const repo = await deps.repoStore.findRepositoryById(
      ctx.event.data.userId,
      ctx.event.data.repoId,
    );
    if (!repo) {
      return null;
    }

    return {
      id: repo.id,
      userId: repo.userId,
      installationId: repo.installationId,
      embeddingProvider: repo.embeddingProvider,
    };
  });

  if (!repoMeta) {
    return { status: "skipped", reason: "repository_not_found" };
  }

  if (!repoMeta.installationId) {
    return { status: "skipped", reason: "missing_installation" };
  }

  return ctx.step.run("incremental-reindex", async () => {
    try {
      const result = await indexRepository(deps, {
        userId: repoMeta.userId,
        repoId: repoMeta.id,
        ...(repoMeta.embeddingProvider
          ? { embeddingProvider: repoMeta.embeddingProvider }
          : {}),
      });

      ctx.logger?.info("Incremental repository re-index complete", {
        repoId: repoMeta.id,
        deliveryId: ctx.event.data.deliveryId,
        commitSha: result.summary.commitSha,
        filesProcessed: result.summary.filesProcessed,
        filesSkipped: result.summary.filesSkipped,
        filesRemoved: result.summary.filesRemoved,
        chunksWritten: result.summary.chunksWritten,
      });

      return {
        status: "indexed" as const,
        summary: result.summary,
        repository: {
          id: result.repository.id,
          status: result.repository.status,
          lastIndexedCommit: result.repository.lastIndexedCommit,
          chunkCount: result.repository.chunkCount,
        },
      };
    } catch (error) {
      if (isPermanentReindexError(error)) {
        const message =
          error instanceof Error
            ? error.message
            : "Incremental re-index failed permanently.";
        throw new NonRetriableError(message, { cause: error });
      }
      throw error;
    }
  });
}

export const reindexRepositoryOnPush = inngest.createFunction(
  {
    id: "reindex-repository-on-push",
    triggers: [githubRepoPushEvent],
    retries: 4,
    concurrency: [{ limit: 1, key: "event.data.repoId" }],
  },
  async ({ event, step, logger }) => {
    return executeReindexRepositoryOnPush(
      {
        repoStore: getRepoStore(),
        chunkStore: getChunkStore(),
        githubClient: getGitHubAppClient(),
        credRepo: getCredentialRepository(),
        prefRepo: getAiPreferencesRepository(),
        embeddingsClient: getEmbeddingsClient(),
      },
      {
        event,
        step: {
          run: <TResult>(id: string, fn: () => Promise<TResult> | TResult) =>
            step.run(id, fn) as Promise<TResult>,
        },
        logger,
      },
    );
  },
);
