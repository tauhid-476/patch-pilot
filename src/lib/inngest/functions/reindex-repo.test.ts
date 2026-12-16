import { NonRetriableError } from "inngest";
import { describe, expect, it, vi } from "vitest";
import type { RepositoryStatus } from "@/db/schema";
import { encryptSecret } from "@/lib/credentials/crypto";
import type {
  AiPreferencesRecord,
  AiPreferencesRepository,
} from "@/lib/credentials/preferences-repository";
import {
  EMBEDDING_DIMENSIONS,
  type EmbeddingProvider,
} from "@/lib/credentials/providers";
import type {
  CredentialRecord,
  CredentialRepository,
} from "@/lib/credentials/repository";
import type { EmbeddingsClient } from "@/lib/embeddings/client";
import { GitHubApiError, type GitHubAppClient } from "@/lib/github/client";
import { computeSha256 } from "@/lib/indexing/filter";
import type {
  ChunkStore,
  CodeChunkInsert,
  StoredCodeChunk,
} from "@/lib/indexing/repository";
import { indexRepository } from "@/lib/indexing/service";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import {
  executeReindexRepositoryOnPush,
  type StepRunnerLike,
} from "./reindex-repo";

type StoredChunkWithVector = StoredCodeChunk & {
  embedding: number[] | null;
};

function createHarness(options: {
  embeddingProvider?: EmbeddingProvider;
  embeddingsKey?: string | null;
} = {}) {
  process.env.CREDENTIALS_ENCRYPTION_KEY ??= "44".repeat(32);

  const repo: RepositoryRecord = {
    id: "22222222-2222-4222-8222-000000000001",
    userId: "user_1",
    installationId: 5001,
    githubRepoId: 4201,
    owner: "octocat",
    name: "demo-app",
    defaultBranch: "main",
    lastIndexedCommit: null,
    embeddingProvider: null,
    embeddingModel: null,
    status: "pending",
    chunkCount: 0,
    createdAt: new Date("2026-04-01T12:00:00.000Z"),
  };

  const chunks: StoredChunkWithVector[] = [];
  const statusHistory: RepositoryStatus[] = [];

  const repoStore = {
    findRepositoryById: vi.fn(async (userId: string, repoId: string) => {
      if (repo.userId !== userId || repo.id !== repoId) return null;
      return {
        ...repo,
        chunkCount: chunks.filter((c) => c.repoId === repo.id).length,
      };
    }),
  } as unknown as RepoStore;

  const chunkStore: ChunkStore = {
    async setRepositoryIndexingStatus(
      repoId,
      status,
      lastIndexedCommit,
      embeddingMeta,
    ) {
      if (repo.id !== repoId) return;
      statusHistory.push(status);
      repo.status = status;
      if (lastIndexedCommit !== undefined) {
        repo.lastIndexedCommit = lastIndexedCommit;
      }
      if (embeddingMeta !== undefined) {
        repo.embeddingProvider = embeddingMeta.embeddingProvider;
        repo.embeddingModel = embeddingMeta.embeddingModel;
      }
    },
    async listFileHashesByRepo(repoId) {
      const map = new Map<string, string>();
      for (const c of chunks) {
        if (c.repoId === repoId) map.set(c.filePath, c.fileHash);
      }
      return map;
    },
    async listFilesMissingEmbeddings(repoId) {
      const paths = new Set<string>();
      for (const c of chunks) {
        if (c.repoId === repoId && c.embedding === null) {
          paths.add(c.filePath);
        }
      }
      return [...paths];
    },
    async deleteChunksForFiles(repoId, filePaths) {
      const set = new Set(filePaths);
      for (let i = chunks.length - 1; i >= 0; i -= 1) {
        if (chunks[i]!.repoId === repoId && set.has(chunks[i]!.filePath)) {
          chunks.splice(i, 1);
        }
      }
    },
    async insertChunks(repoId, drafts: CodeChunkInsert[]) {
      for (const draft of drafts) {
        chunks.push({
          id: `chunk-${chunks.length + 1}`,
          repoId,
          filePath: draft.filePath,
          fileHash: draft.fileHash,
          symbolName: draft.symbolName,
          startLine: draft.startLine,
          endLine: draft.endLine,
          language: draft.language,
          content: draft.content,
          embedding: draft.embedding ?? null,
        });
      }
    },
    async countChunksByRepo(repoId) {
      return chunks.filter((c) => c.repoId === repoId).length;
    },
    async listRepoChunkFiles() {
      return [];
    },
    async queryRepoChunks() {
      return { chunks: [], total: 0 };
    },
  };

  const provider = options.embeddingProvider ?? "openai";
  const credMap = new Map<string, CredentialRecord>();
  if (options.embeddingsKey !== null) {
    credMap.set("user_1:embeddings", {
      provider: "embeddings",
      encryptedValue: encryptSecret(
        options.embeddingsKey ?? "sk-test-embed-key",
        undefined,
        "user_1:embeddings",
      ),
      fingerprint: "fp",
      hint: "key",
      status: "valid",
      lastValidatedAt: new Date(),
      updatedAt: new Date(),
    });
  }

  const credRepo = {
    find: vi.fn(async (uid: string, slot: string) => {
      return credMap.get(`${uid}:${slot}`) ?? null;
    }),
  } as unknown as CredentialRepository;

  const prefRecord: AiPreferencesRecord = {
    llmProvider: "openai",
    llmModel: "gpt-4.1",
    embeddingProvider: provider,
    embeddingModel:
      provider === "google"
        ? "gemini-embedding-001"
        : "text-embedding-3-small",
    updatedAt: new Date(),
  };

  const prefRepo = {
    find: vi.fn(async () => prefRecord),
  } as unknown as AiPreferencesRepository;

  const embeddingsClient: EmbeddingsClient = {
    embedTexts: vi.fn(async ({ texts }: { texts: string[] }) =>
      texts.map((_, idx) =>
        Array.from({ length: EMBEDDING_DIMENSIONS }, (__, dim) =>
          dim === 0 ? idx + 1 : 0.05,
        ),
      ),
    ),
    embedQuery: vi.fn(),
  };

  const stepCalls: string[] = [];
  const step: StepRunnerLike = {
    run: vi.fn(async (id: string, fn: () => Promise<unknown> | unknown) => {
      stepCalls.push(id);
      return fn();
    }) as StepRunnerLike["run"],
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  return {
    repo,
    chunks,
    statusHistory,
    repoStore,
    chunkStore,
    credRepo,
    prefRepo,
    prefRecord,
    embeddingsClient,
    step,
    stepCalls,
    logger,
  };
}

function makeGitHubClient(
  files: Array<{ path: string; content: string }>,
  commitSha: string,
): GitHubAppClient {
  return {
    getInstallUrl: vi.fn(),
    getInstallation: vi.fn(),
    listAppInstallations: vi.fn(),
    listInstallationRepositories: vi.fn(),
    fetchRepositoryFiles: vi.fn(async () => ({
      commitSha,
      truncated: false,
      files: files.map((f) => ({
        path: f.path,
        content: f.content,
        sha256: computeSha256(f.content),
        size: Buffer.byteLength(f.content, "utf8"),
      })),
    })),
    fetchPullRequestDiff: vi.fn(async () => ""),
  };
}

describe("executeReindexRepositoryOnPush", () => {
  it("re-chunks and re-embeds only sha256-changed files, skips unchanged files, removes deleted files, and updates status/commit", async () => {
    const harness = createHarness();
    const unchangedContent = "export function stable() {\n  return 42;\n}\n";
    const originalContent = "export function handler() {\n  return 'v1';\n}\n";
    const deletedContent = "export const LEGACY = true;\n";

    // Initial full index at commit-1
    await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient(
          [
            { path: "src/stable.ts", content: unchangedContent },
            { path: "src/handler.ts", content: originalContent },
            { path: "src/legacy.ts", content: deletedContent },
          ],
          "commit-1",
        ),
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        embeddingsClient: harness.embeddingsClient,
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    const stableChunkId = harness.chunks.find(
      (c) => c.filePath === "src/stable.ts",
    )?.id;
    vi.mocked(harness.embeddingsClient.embedTexts).mockClear();
    harness.statusHistory.length = 0;

    // Even if user switches default embedding preference, incremental push preserves repo's locked provider.
    harness.prefRecord.embeddingProvider = "google";

    const updatedHandler =
      "export function handler() {\n  return 'v2';\n}\n\nexport function helper() {\n  return 'ok';\n}\n";

    const result = await executeReindexRepositoryOnPush(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient(
          [
            { path: "src/stable.ts", content: unchangedContent },
            { path: "src/handler.ts", content: updatedHandler },
          ],
          "commit-2",
        ),
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        embeddingsClient: harness.embeddingsClient,
      },
      {
        event: {
          name: "github/repo.push",
          data: {
            deliveryId: "del-push-2",
            repoId: harness.repo.id,
            userId: "user_1",
            installationId: 5001,
            owner: "octocat",
            name: "demo-app",
            branch: "main",
            commitSha: "commit-2",
          },
        },
        step: harness.step,
        logger: harness.logger,
      },
    );

    expect(harness.stepCalls).toEqual([
      "load-repository",
      "incremental-reindex",
    ]);
    expect(result).toMatchObject({
      status: "indexed",
      summary: {
        filesTotal: 2,
        filesProcessed: 1,
        filesSkipped: 1,
        filesRemoved: 1,
        chunksWritten: 2,
        totalChunks: 3,
        commitSha: "commit-2",
        embeddingProvider: "openai",
      },
      repository: {
        id: harness.repo.id,
        status: "indexed",
        lastIndexedCommit: "commit-2",
        chunkCount: 3,
      },
    });

    // Unchanged file's chunk is untouched and was not re-embedded.
    expect(
      harness.chunks.find((c) => c.filePath === "src/stable.ts")?.id,
    ).toBe(stableChunkId);
    expect(harness.embeddingsClient.embedTexts).toHaveBeenCalledTimes(1);
    const embedCall = vi.mocked(harness.embeddingsClient.embedTexts).mock
      .calls[0]![0];
    expect(embedCall.provider).toBe("openai");
    expect(embedCall.texts).toHaveLength(2);
    expect(embedCall.texts.every((t) => t.includes("src/handler.ts"))).toBe(
      true,
    );

    // Deleted file's chunks are removed.
    expect(harness.chunks.some((c) => c.filePath === "src/legacy.ts")).toBe(
      false,
    );
    expect(harness.statusHistory).toEqual(["indexing", "indexed"]);
    expect(harness.repo.lastIndexedCommit).toBe("commit-2");
  });

  it("skips cleanly when the repository no longer exists", async () => {
    const harness = createHarness();
    const result = await executeReindexRepositoryOnPush(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient([], "commit-2"),
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        embeddingsClient: harness.embeddingsClient,
      },
      {
        event: {
          name: "github/repo.push",
          data: {
            deliveryId: "del-missing",
            repoId: "22222222-2222-4222-8222-999999999999",
            userId: "user_1",
            installationId: 5001,
            owner: "octocat",
            name: "demo-app",
            branch: "main",
            commitSha: "commit-2",
          },
        },
        step: harness.step,
        logger: harness.logger,
      },
    );

    expect(result).toEqual({
      status: "skipped",
      reason: "repository_not_found",
    });
  });

  it("wraps missing embeddings configuration in NonRetriableError while keeping transient errors retriable", async () => {
    const noKeyHarness = createHarness({ embeddingsKey: null });

    await expect(
      executeReindexRepositoryOnPush(
        {
          repoStore: noKeyHarness.repoStore,
          chunkStore: noKeyHarness.chunkStore,
          githubClient: makeGitHubClient(
            [{ path: "src/a.ts", content: "export const a = 1;\n" }],
            "commit-2",
          ),
          credRepo: noKeyHarness.credRepo,
          prefRepo: noKeyHarness.prefRepo,
          embeddingsClient: noKeyHarness.embeddingsClient,
        },
        {
          event: {
            name: "github/repo.push",
            data: {
              deliveryId: "del-nokey",
              repoId: noKeyHarness.repo.id,
              userId: "user_1",
              installationId: 5001,
              owner: "octocat",
              name: "demo-app",
              branch: "main",
              commitSha: "commit-2",
            },
          },
          step: noKeyHarness.step,
          logger: noKeyHarness.logger,
        },
      ),
    ).rejects.toBeInstanceOf(NonRetriableError);

    const transientHarness = createHarness();
    const failingGitHub = makeGitHubClient([], "commit-2");
    failingGitHub.fetchRepositoryFiles = vi.fn(async () => {
      throw new GitHubApiError("GitHub temporarily unavailable", 502);
    });

    await expect(
      executeReindexRepositoryOnPush(
        {
          repoStore: transientHarness.repoStore,
          chunkStore: transientHarness.chunkStore,
          githubClient: failingGitHub,
          credRepo: transientHarness.credRepo,
          prefRepo: transientHarness.prefRepo,
          embeddingsClient: transientHarness.embeddingsClient,
        },
        {
          event: {
            name: "github/repo.push",
            data: {
              deliveryId: "del-502",
              repoId: transientHarness.repo.id,
              userId: "user_1",
              installationId: 5001,
              owner: "octocat",
              name: "demo-app",
              branch: "main",
              commitSha: "commit-2",
            },
          },
          step: transientHarness.step,
          logger: transientHarness.logger,
        },
      ),
    ).rejects.toBeInstanceOf(GitHubApiError);
  });
});
