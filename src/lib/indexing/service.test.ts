import { describe, expect, it, vi } from "vitest";
import type { RepositoryStatus } from "@/db/schema";
import { encryptSecret } from "@/lib/credentials/crypto";
import type {
  AiPreferencesRecord,
  AiPreferencesRepository,
} from "@/lib/credentials/preferences-repository";
import { EmbeddingProviderSwitchError } from "@/lib/credentials/preferences-service";
import {
  EMBEDDING_DIMENSIONS,
  type EmbeddingProvider,
} from "@/lib/credentials/providers";
import type {
  CredentialRecord,
  CredentialRepository,
} from "@/lib/credentials/repository";
import {
  EmbeddingsConfigurationError,
  EmbeddingsKeyError,
  type EmbeddingsClient,
} from "@/lib/embeddings/client";
import { GitHubApiError, type GitHubAppClient } from "@/lib/github/client";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import {
  RepositoryNotFoundError,
  RepositoryValidationError,
} from "@/lib/repos/service";
import { computeSha256 } from "./filter";
import type {
  ChunkStore,
  CodeChunkInsert,
  RepoChunkFileSummary,
  RepoChunkQuery,
  StoredCodeChunk,
} from "./repository";
import { getRepositoryChunks, indexRepository } from "./service";

type StoredChunkWithVector = StoredCodeChunk & {
  embedding: number[] | null;
};

function createInMemoryHarness(initialRepo?: Partial<RepositoryRecord>) {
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
    ...initialRepo,
  };

  const repos: RepositoryRecord[] = [repo];
  const chunks: StoredChunkWithVector[] = [];
  const statusHistory: RepositoryStatus[] = [];

  const repoStore = {
    async findRepositoryById(userId: string, repoId: string) {
      const found = repos.find((r) => r.userId === userId && r.id === repoId);
      if (!found) return null;
      return {
        ...found,
        chunkCount: chunks.filter((c) => c.repoId === found.id).length,
      };
    },
  } as unknown as RepoStore;

  const chunkStore: ChunkStore = {
    async setRepositoryIndexingStatus(
      repoId,
      status,
      lastIndexedCommit,
      embeddingMeta,
    ) {
      statusHistory.push(status);
      const target = repos.find((r) => r.id === repoId);
      if (target) {
        target.status = status;
        if (lastIndexedCommit !== undefined) {
          target.lastIndexedCommit = lastIndexedCommit;
        }
        if (embeddingMeta !== undefined) {
          target.embeddingProvider = embeddingMeta.embeddingProvider;
          target.embeddingModel = embeddingMeta.embeddingModel;
        }
      }
    },
    async listFileHashesByRepo(repoId) {
      const map = new Map<string, string>();
      for (const chunk of chunks) {
        if (chunk.repoId === repoId) {
          map.set(chunk.filePath, chunk.fileHash);
        }
      }
      return map;
    },
    async listFilesMissingEmbeddings(repoId) {
      const paths = new Set<string>();
      for (const chunk of chunks) {
        if (chunk.repoId === repoId && chunk.embedding === null) {
          paths.add(chunk.filePath);
        }
      }
      return [...paths];
    },
    async deleteChunksForFiles(repoId, filePaths) {
      const targetSet = new Set(filePaths);
      for (let i = chunks.length - 1; i >= 0; i -= 1) {
        if (chunks[i]!.repoId === repoId && targetSet.has(chunks[i]!.filePath)) {
          chunks.splice(i, 1);
        }
      }
    },
    async deleteAllChunksForRepo(repoId) {
      for (let i = chunks.length - 1; i >= 0; i -= 1) {
        if (chunks[i]!.repoId === repoId) {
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
    async countEmbeddedChunksByRepo(repoId) {
      return chunks.filter((c) => c.repoId === repoId && c.embedding !== null)
        .length;
    },
    async listRepoChunkFiles(repoId): Promise<RepoChunkFileSummary[]> {
      const byFile = new Map<string, RepoChunkFileSummary>();
      for (const chunk of chunks) {
        if (chunk.repoId !== repoId) continue;
        const existing = byFile.get(chunk.filePath);
        if (existing) {
          existing.chunkCount += 1;
        } else {
          byFile.set(chunk.filePath, {
            filePath: chunk.filePath,
            fileHash: chunk.fileHash,
            language: chunk.language,
            chunkCount: 1,
          });
        }
      }
      return [...byFile.values()].sort((a, b) =>
        a.filePath.localeCompare(b.filePath),
      );
    },
    async queryRepoChunks(repoId, query: RepoChunkQuery = {}) {
      let filtered = chunks.filter((c) => c.repoId === repoId);
      if (query.filePath) {
        filtered = filtered.filter((c) => c.filePath === query.filePath);
      }
      if (query.language && query.language !== "all") {
        filtered = filtered.filter((c) => c.language === query.language);
      }
      if (query.q?.trim()) {
        const needle = query.q.trim().toLowerCase();
        filtered = filtered.filter(
          (c) =>
            c.filePath.toLowerCase().includes(needle) ||
            (c.symbolName?.toLowerCase().includes(needle) ?? false),
        );
      }
      filtered.sort(
        (a, b) =>
          a.filePath.localeCompare(b.filePath) || a.startLine - b.startLine,
      );
      const offset = Math.max(0, query.offset ?? 0);
      const limit = Math.min(100, Math.max(1, query.limit ?? 50));
      return {
        total: filtered.length,
        chunks: filtered.slice(offset, offset + limit).map((item) => ({
          id: item.id,
          repoId: item.repoId,
          filePath: item.filePath,
          fileHash: item.fileHash,
          symbolName: item.symbolName,
          startLine: item.startLine,
          endLine: item.endLine,
          language: item.language,
          content: item.content,
        })),
      };
    },
  };

  return { repo, chunks, statusHistory, repoStore, chunkStore };
}

function makeCredentialDeps(options: {
  userId?: string;
  embeddingProvider?: EmbeddingProvider;
  embeddingsKey?: string | null;
  googleKey?: string | null;
}) {
  const userId = options.userId ?? "user_1";
  const provider = options.embeddingProvider ?? "openai";
  process.env.CREDENTIALS_ENCRYPTION_KEY ??= "44".repeat(32);

  const credMap = new Map<string, CredentialRecord>();
  if (options.embeddingsKey) {
    credMap.set(`${userId}:embeddings`, {
      provider: "embeddings",
      encryptedValue: encryptSecret(
        options.embeddingsKey,
        undefined,
        `${userId}:embeddings`,
      ),
      fingerprint: "fp",
      hint: "1234",
      status: "valid",
      lastValidatedAt: new Date(),
      updatedAt: new Date(),
    });
  }
  if (options.googleKey) {
    credMap.set(`${userId}:google`, {
      provider: "google",
      encryptedValue: encryptSecret(
        options.googleKey,
        undefined,
        `${userId}:google`,
      ),
      fingerprint: "fp",
      hint: "5678",
      status: "valid",
      lastValidatedAt: new Date(),
      updatedAt: new Date(),
    });
  }

  const credRepo = {
    async find(uid: string, slot: string) {
      return credMap.get(`${uid}:${slot}`) ?? null;
    },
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
    async find(uid: string) {
      return uid === userId ? prefRecord : null;
    },
  } as unknown as AiPreferencesRepository;

  return { credRepo, prefRepo };
}

function makeEmbeddingsClient(seed = 0.05): EmbeddingsClient {
  return {
    embedTexts: vi.fn(async ({ texts }: { texts: string[] }) =>
      texts.map((_, idx) =>
        Array.from({ length: EMBEDDING_DIMENSIONS }, (__, dim) =>
          dim === 0 ? idx + 1 : seed,
        ),
      ),
    ),
    embedQuery: vi.fn(async () =>
      Array.from({ length: EMBEDDING_DIMENSIONS }, (_, dim) =>
        dim === 0 ? 1 : seed,
      ),
    ),
  };
}

function makeGitHubClient(
  files: Array<{ path: string; content: string }>,
  commitSha = "commit-111",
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

describe("indexing service", () => {
  it("indexes TS, Python, and markdown fallback chunks with sha256 hashes", async () => {
    const harness = createInMemoryHarness();
    const tsCode = "export function add(a: number, b: number) {\n  return a + b;\n}\n";
    const pyCode = "def ping():\n    return 'pong'\n";
    const mdDoc = "# Overview\n\nSome documentation text.\n";

    const githubClient = makeGitHubClient(
      [
        { path: "src/math.ts", content: tsCode },
        { path: "worker/health.py", content: pyCode },
        { path: "README.md", content: mdDoc },
      ],
      "deadbeef1234",
    );

    const result = await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient,
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    expect(harness.statusHistory).toEqual(["indexing", "indexed"]);
    expect(result.repository.status).toBe("indexed");
    expect(result.repository.lastIndexedCommit).toBe("deadbeef1234");
    expect(result.repository.chunkCount).toBe(3);
    expect(result.summary).toMatchObject({
      filesTotal: 3,
      filesProcessed: 3,
      filesSkipped: 0,
      filesRemoved: 0,
      chunksWritten: 3,
      totalChunks: 3,
    });

    const tsChunk = harness.chunks.find((c) => c.filePath === "src/math.ts");
    expect(tsChunk).toMatchObject({
      symbolName: "add",
      language: "typescript",
      startLine: 1,
      endLine: 3,
      fileHash: computeSha256(tsCode),
    });

    const mdChunk = harness.chunks.find((c) => c.filePath === "README.md");
    expect(mdChunk).toMatchObject({
      symbolName: null,
      language: "markdown",
      startLine: 1,
      endLine: 3,
      fileHash: computeSha256(mdDoc),
    });
  });

  it("generates 1536-dim embeddings with the configured provider and locks the repo vector space", async () => {
    const harness = createInMemoryHarness();
    const { credRepo, prefRepo } = makeCredentialDeps({
      embeddingProvider: "google",
      googleKey: "AIzaSyTestGoogleEmbedKey",
    });
    const embeddingsClient = makeEmbeddingsClient(0.25);

    const result = await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient([
          {
            path: "src/auth.ts",
            content: "export function verifyToken() { return true; }\n",
          },
        ]),
        credRepo,
        prefRepo,
        embeddingsClient,
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    expect(embeddingsClient.embedTexts).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "google",
        taskType: "RETRIEVAL_DOCUMENT",
      }),
    );
    expect(harness.chunks[0]?.embedding).toHaveLength(1536);
    expect(result.repository.embeddingProvider).toBe("google");
    expect(result.repository.embeddingModel).toBe("gemini-embedding-001");
    expect(result.summary.embeddingProvider).toBe("google");
  });

  it("blocks mixing vector spaces on incremental re-index and allows explicit force re-index to switch providers", async () => {
    const harness = createInMemoryHarness();
    const { credRepo, prefRepo } = makeCredentialDeps({
      embeddingProvider: "openai",
      embeddingsKey: "sk-openai-embed-key",
      googleKey: "AIzaSyGoogleEmbedKey",
    });
    const embeddingsClient = makeEmbeddingsClient(0.1);
    const githubClient = makeGitHubClient(
      [{ path: "src/app.ts", content: "export const A = 1;\n" }],
      "commit-1",
    );

    await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient,
        credRepo,
        prefRepo,
        embeddingsClient,
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    expect(harness.repo.embeddingProvider).toBe("openai");

    // Attempting an incremental re-index with Google must fail cleanly without touching chunks.
    await expect(
      indexRepository(
        {
          repoStore: harness.repoStore,
          chunkStore: harness.chunkStore,
          githubClient,
          credRepo,
          prefRepo,
          embeddingsClient,
        },
        {
          userId: "user_1",
          repoId: harness.repo.id,
          embeddingProvider: "google",
        },
      ),
    ).rejects.toBeInstanceOf(EmbeddingProviderSwitchError);

    expect(harness.chunks).toHaveLength(1);
    expect(harness.repo.embeddingProvider).toBe("openai");

    // Explicit force: true wipes and re-embeds all chunks under Google.
    const switched = await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient,
        credRepo,
        prefRepo,
        embeddingsClient,
      },
      {
        userId: "user_1",
        repoId: harness.repo.id,
        force: true,
        embeddingProvider: "google",
      },
    );

    expect(switched.repository.embeddingProvider).toBe("google");
    expect(switched.repository.embeddingModel).toBe("gemini-embedding-001");
    expect(harness.chunks).toHaveLength(1);
  });

  it("preserves existing chunks when embeddings key is missing or rejected", async () => {
    const harness = createInMemoryHarness();
    const { credRepo: validCreds, prefRepo } = makeCredentialDeps({
      embeddingProvider: "openai",
      embeddingsKey: "sk-valid-key",
    });
    const githubClient = makeGitHubClient([
      { path: "src/app.ts", content: "export const B = 2;\n" },
    ]);

    await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient,
        credRepo: validCreds,
        prefRepo,
        embeddingsClient: makeEmbeddingsClient(),
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    const existingId = harness.chunks[0]?.id;

    // Missing key
    const { credRepo: emptyCreds } = makeCredentialDeps({
      embeddingProvider: "openai",
      embeddingsKey: null,
    });
    await expect(
      indexRepository(
        {
          repoStore: harness.repoStore,
          chunkStore: harness.chunkStore,
          githubClient,
          credRepo: emptyCreds,
          prefRepo,
          embeddingsClient: makeEmbeddingsClient(),
        },
        { userId: "user_1", repoId: harness.repo.id, force: true },
      ),
    ).rejects.toBeInstanceOf(EmbeddingsConfigurationError);
    expect(harness.chunks[0]?.id).toBe(existingId);

    // Rejected key during embedding API call
    const failingEmbeddingsClient: EmbeddingsClient = {
      embedTexts: vi.fn(async () => {
        throw new EmbeddingsKeyError("OpenAI rejected your embeddings key (HTTP 401).");
      }),
      embedQuery: vi.fn(),
    };
    await expect(
      indexRepository(
        {
          repoStore: harness.repoStore,
          chunkStore: harness.chunkStore,
          githubClient,
          credRepo: validCreds,
          prefRepo,
          embeddingsClient: failingEmbeddingsClient,
        },
        { userId: "user_1", repoId: harness.repo.id, force: true },
      ),
    ).rejects.toBeInstanceOf(EmbeddingsKeyError);
    expect(harness.chunks[0]?.id).toBe(existingId);
  });

  it("incrementally skips unchanged files, updates modified files, and removes deleted files", async () => {
    const harness = createInMemoryHarness();
    const unchangedTs = "export const VERSION = 1;\n";
    const originalPy = "def run():\n    return 1\n";
    const removedMd = "# Old doc\n";

    await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient(
          [
            { path: "src/version.ts", content: unchangedTs },
            { path: "app/run.py", content: originalPy },
            { path: "OLD.md", content: removedMd },
          ],
          "commit-1",
        ),
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    const unchangedChunkId = harness.chunks.find(
      (c) => c.filePath === "src/version.ts",
    )?.id;

    const updatedPy = "def run():\n    return 2\n\ndef extra():\n    return 3\n";
    const secondRun = await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient(
          [
            { path: "src/version.ts", content: unchangedTs },
            { path: "app/run.py", content: updatedPy },
          ],
          "commit-2",
        ),
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    expect(secondRun.summary).toMatchObject({
      filesTotal: 2,
      filesProcessed: 1,
      filesSkipped: 1,
      filesRemoved: 1,
      chunksWritten: 2,
      totalChunks: 3,
      commitSha: "commit-2",
    });

    // Unchanged file kept its exact chunk row untouched.
    expect(
      harness.chunks.find((c) => c.filePath === "src/version.ts")?.id,
    ).toBe(unchangedChunkId);
    // Removed file's chunks are deleted.
    expect(harness.chunks.some((c) => c.filePath === "OLD.md")).toBe(false);
    // Modified file has updated chunks & sha256.
    const pyChunks = harness.chunks.filter((c) => c.filePath === "app/run.py");
    expect(pyChunks.map((c) => c.symbolName)).toEqual(["run", "extra"]);
    expect(pyChunks[0]?.fileHash).toBe(computeSha256(updatedPy));
  });

  it("marks repository status as failed when GitHub file fetch throws", async () => {
    const harness = createInMemoryHarness();
    const githubClient = makeGitHubClient([]);
    githubClient.fetchRepositoryFiles = vi.fn(async () => {
      throw new GitHubApiError("GitHub unavailable", 502);
    });

    await expect(
      indexRepository(
        {
          repoStore: harness.repoStore,
          chunkStore: harness.chunkStore,
          githubClient,
        },
        { userId: "user_1", repoId: harness.repo.id },
      ),
    ).rejects.toThrow(GitHubApiError);

    expect(harness.repo.status).toBe("failed");
  });

  it("queries repository chunks with search and language filters while enforcing ownership", async () => {
    const harness = createInMemoryHarness();
    await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient([
          { path: "src/math.ts", content: "export function add(a: number, b: number) { return a + b; }\n" },
          { path: "worker/job.py", content: "def sync_data():\n    pass\n" },
        ]),
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    const pyOnly = await getRepositoryChunks(
      { repoStore: harness.repoStore, chunkStore: harness.chunkStore },
      { userId: "user_1", repoId: harness.repo.id, language: "python" },
    );
    expect(pyOnly.files).toHaveLength(2);
    expect(pyOnly.total).toBe(1);
    expect(pyOnly.chunks[0]?.symbolName).toBe("sync_data");

    await expect(
      getRepositoryChunks(
        { repoStore: harness.repoStore, chunkStore: harness.chunkStore },
        { userId: "user_1", repoId: "not-a-uuid" },
      ),
    ).rejects.toThrow(RepositoryValidationError);

    await expect(
      getRepositoryChunks(
        { repoStore: harness.repoStore, chunkStore: harness.chunkStore },
        { userId: "other_user", repoId: harness.repo.id },
      ),
    ).rejects.toThrow(RepositoryNotFoundError);
  });
});
