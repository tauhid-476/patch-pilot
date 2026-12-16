import { randomUUID } from "node:crypto";
import type { AiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import {
  resolveActiveEmbeddingConfig,
  resolveActiveLlmConfig,
} from "@/lib/credentials/preferences-service";
import type { CredentialRepository } from "@/lib/credentials/repository";
import { resolveProviderCredential } from "@/lib/credentials/service";
import {
  formatChunkForEmbedding,
  type EmbeddingsClient,
} from "@/lib/embeddings/client";
import { logGitHubEvent } from "@/lib/github/log";
import { chunkFile, chunkLineWindow, type CodeChunkDraft } from "@/lib/indexing/chunker";
import { detectLanguage } from "@/lib/indexing/filter";
import type {
  ChunkStore,
  CodeChunkInsert,
  RepositoryEmbeddingMeta,
} from "@/lib/indexing/repository";
import type { ReviewAiRequestedEventData } from "@/lib/inngest/events";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import { parseUnifiedDiff } from "@/lib/reviews/diff-parser";
import type { ReviewStore } from "@/lib/reviews/repository";
import { sanitizeErrorMessage } from "@/lib/sandbox/redact";
import {
  assertDemoRateLimit,
  type DemoRateLimitConfig,
  type DemoRunStore,
} from "./rate-limit";
import {
  buildDemoCommitSha,
  DEMO_PR_DIFF,
  getDemoRepoConfig,
  getDemoSeedFiles,
  type DemoRepoConfig,
} from "./seed-repo";

export class DemoConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DemoConfigurationError";
  }
}

export type DemoTriggerDeps = {
  repoStore: Pick<
    RepoStore,
    "findDemoRepositoryByUser" | "createRepository" | "findRepositoryById"
  >;
  chunkStore: ChunkStore;
  reviewStore: Pick<
    ReviewStore,
    "createPendingReview" | "failReview" | "findActiveDemoReviewByUser"
  >;
  demoStore: DemoRunStore;
  credRepo: CredentialRepository;
  prefRepo: AiPreferencesRepository;
  embeddingsClient?: EmbeddingsClient;
  enqueueAiReview: (data: ReviewAiRequestedEventData) => Promise<void>;
  env?: Record<string, string | undefined>;
  now?: () => number;
  rateLimitConfig?: DemoRateLimitConfig;
};

export type TriggerDemoReviewResult = {
  reviewId: string;
  repoId: string;
  repoFullName: string;
  prNumber: number;
  status: "pending";
  llmSource: "user" | "platform";
  e2bSource: "user" | "platform";
};

function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code = "code" in error ? (error as { code?: unknown }).code : undefined;
  return code === "23505";
}

export async function ensureDemoCredentialsAvailable(
  deps: Pick<DemoTriggerDeps, "credRepo" | "prefRepo" | "env">,
  userId: string,
): Promise<{
  llmSource: "user" | "platform";
  e2bSource: "user" | "platform";
}> {
  const [llm, e2b] = await Promise.all([
    resolveActiveLlmConfig(deps.credRepo, deps.prefRepo, userId, {
      env: deps.env,
      allowPlatformFallback: true,
    }),
    resolveProviderCredential(deps.credRepo, userId, "e2b", {
      env: deps.env,
      allowPlatformFallback: true,
    }),
  ]);

  const missing: string[] = [];
  if (!llm.apiKey || llm.source === "none") {
    missing.push(
      "LLM key (set PLATFORM_OPENAI_API_KEY, PLATFORM_ANTHROPIC_API_KEY, or PLATFORM_GOOGLE_API_KEY, or add a BYOK key in Settings)",
    );
  }
  if (!e2b.apiKey || e2b.source === "none") {
    missing.push(
      "E2B sandbox key (set PLATFORM_E2B_API_KEY or add an E2B key in Settings)",
    );
  }

  if (missing.length > 0) {
    throw new DemoConfigurationError(
      `Demo Mode requires ${missing.join(" and ")}.`,
    );
  }

  return {
    llmSource: llm.source as "user" | "platform",
    e2bSource: e2b.source as "user" | "platform",
  };
}

export async function seedDemoRepositoryChunks(
  deps: Pick<
    DemoTriggerDeps,
    "chunkStore" | "credRepo" | "prefRepo" | "embeddingsClient" | "env"
  >,
  repo: Pick<RepositoryRecord, "id" | "userId" | "embeddingProvider">,
  options: {
    commitSha?: string;
    force?: boolean;
  } = {},
): Promise<{
  chunksWritten: number;
  embedded: boolean;
}> {
  const seedFiles = getDemoSeedFiles();
  const commitSha = options.commitSha ?? getDemoRepoConfig(deps.env).baseCommitSha;

  await deps.chunkStore.setRepositoryIndexingStatus(repo.id, "indexing");

  try {
    const allChunks: CodeChunkDraft[] = [];
    for (const file of seedFiles) {
      try {
        const chunks = await chunkFile({
          filePath: file.path,
          content: file.content,
          fileHash: file.sha256,
        });
        allChunks.push(...chunks);
      } catch {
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
    let embedded = false;

    if (deps.embeddingsClient && allChunks.length > 0) {
      try {
        const resolvedEmb = await resolveActiveEmbeddingConfig(
          deps.credRepo,
          deps.prefRepo,
          repo.userId,
          {
            env: deps.env,
            allowPlatformFallback: true,
            overrideProvider: repo.embeddingProvider,
          },
        );

        if (resolvedEmb.apiKey) {
          const texts = allChunks.map((chunk) =>
            formatChunkForEmbedding(chunk, resolvedEmb.embeddingProvider),
          );
          const vectors = await deps.embeddingsClient.embedTexts({
            provider: resolvedEmb.embeddingProvider,
            apiKey: resolvedEmb.apiKey,
            texts,
            taskType: "RETRIEVAL_DOCUMENT",
          });

          chunksToInsert = allChunks.map((chunk, idx) => ({
            ...chunk,
            embedding: vectors[idx] ?? null,
          }));
          embeddingMeta = {
            embeddingProvider: resolvedEmb.embeddingProvider,
            embeddingModel: resolvedEmb.embeddingModel,
          };
          embedded = true;
        }
      } catch {
        // Fall back to Postgres FTS-only chunks when demo embeddings aren't available.
        logGitHubEvent("demo.embeddings_fallback_fts", { repoId: repo.id });
      }
    }

    if (deps.chunkStore.deleteAllChunksForRepo) {
      await deps.chunkStore.deleteAllChunksForRepo(repo.id);
    } else {
      await deps.chunkStore.deleteChunksForFiles(
        repo.id,
        seedFiles.map((f) => f.path),
      );
    }

    if (chunksToInsert.length > 0) {
      await deps.chunkStore.insertChunks(repo.id, chunksToInsert);
    }

    await deps.chunkStore.setRepositoryIndexingStatus(
      repo.id,
      "indexed",
      commitSha,
      embeddingMeta,
    );

    return {
      chunksWritten: chunksToInsert.length,
      embedded,
    };
  } catch (error) {
    await deps.chunkStore
      .setRepositoryIndexingStatus(repo.id, "failed")
      .catch(() => {});
    throw error;
  }
}

async function ensureDemoRepository(
  deps: Pick<DemoTriggerDeps, "repoStore">,
  userId: string,
  config: DemoRepoConfig,
): Promise<RepositoryRecord> {
  const existing = deps.repoStore.findDemoRepositoryByUser
    ? await deps.repoStore.findDemoRepositoryByUser(userId)
    : null;
  if (existing) {
    return existing;
  }

  try {
    return await deps.repoStore.createRepository({
      userId,
      installationId: null,
      githubRepoId: config.githubRepoId,
      owner: config.owner,
      name: config.name,
      defaultBranch: config.defaultBranch,
      isDemo: true,
      status: "pending",
    });
  } catch (error) {
    if (isUniqueConstraintError(error) && deps.repoStore.findDemoRepositoryByUser) {
      const raced = await deps.repoStore.findDemoRepositoryByUser(userId);
      if (raced) return raced;
    }
    throw error;
  }
}

/**
 * Seeds (if needed) the public demo repository for the signed-in user, creates
 * a pending PR review from the demo diff, records rate-limit usage, and queues
 * the full AI review -> E2B sandbox verification pipeline using platform
 * fallback keys when the user has no BYOK keys configured.
 */
export async function triggerDemoReview(
  deps: DemoTriggerDeps,
  input: { userId: string },
): Promise<TriggerDemoReviewResult> {
  const now = deps.now ?? Date.now;
  const config = getDemoRepoConfig(deps.env);

  await assertDemoRateLimit(
    {
      demoStore: deps.demoStore,
      reviewStore: deps.reviewStore,
      now,
    },
    input.userId,
    deps.rateLimitConfig,
  );

  const credentialSources = await ensureDemoCredentialsAvailable(
    deps,
    input.userId,
  );

  const demoRepo = await ensureDemoRepository(deps, input.userId, config);

  if (
    demoRepo.status !== "indexed" ||
    demoRepo.chunkCount === 0 ||
    demoRepo.lastIndexedCommit !== config.baseCommitSha
  ) {
    await seedDemoRepositoryChunks(deps, demoRepo, {
      commitSha: config.baseCommitSha,
    });
  }

  const changedFiles = parseUnifiedDiff(DEMO_PR_DIFF);
  const commitSha = buildDemoCommitSha(now());
  const deliveryId = `demo-${randomUUID()}`;

  const { review } = await deps.reviewStore.createPendingReview({
    repoId: demoRepo.id,
    prNumber: config.prNumber,
    prTitle: config.prTitle,
    commitSha,
    deliveryId,
    baseBranch: config.baseBranch,
    headBranch: config.headBranch,
    prUrl: config.prUrl,
    changedFiles,
  });

  await deps.demoStore.recordRun({
    userId: input.userId,
    reviewId: review.id,
    createdAt: new Date(now()),
  });

  try {
    await deps.enqueueAiReview({
      reviewId: review.id,
      repoId: demoRepo.id,
      userId: input.userId,
      allowPlatformFallback: true,
    });
  } catch (error) {
    await deps.reviewStore
      .failReview({
        reviewId: review.id,
        errorMessage: sanitizeErrorMessage(
          error,
          "Could not enqueue demo review job.",
        ),
      })
      .catch(() => {});
    throw error;
  }

  logGitHubEvent("demo.review_triggered", {
    reviewId: review.id,
    repoId: demoRepo.id,
    llmSource: credentialSources.llmSource,
    e2bSource: credentialSources.e2bSource,
  });

  return {
    reviewId: review.id,
    repoId: demoRepo.id,
    repoFullName: `${demoRepo.owner}/${demoRepo.name}`,
    prNumber: review.prNumber,
    status: "pending",
    llmSource: credentialSources.llmSource,
    e2bSource: credentialSources.e2bSource,
  };
}
