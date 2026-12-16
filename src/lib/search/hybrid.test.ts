import { describe, expect, it, vi } from "vitest";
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
import {
  EmbeddingsConfigurationError,
  EmbeddingsKeyError,
  type EmbeddingsClient,
} from "@/lib/embeddings/client";
import type {
  ChunkStore,
  FtsSearchHit,
  StoredCodeChunk,
  VectorSearchHit,
} from "@/lib/indexing/repository";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import {
  RepositoryNotFoundError,
  RepositoryValidationError,
} from "@/lib/repos/service";
import {
  DEFAULT_RRF_K,
  fuseHybridResults,
  hybridSearchRepository,
} from "./hybrid";

function makeChunk(
  id: string,
  filePath: string,
  symbolName: string | null,
  startLine = 1,
): StoredCodeChunk {
  return {
    id,
    repoId: "22222222-2222-4222-8222-000000000001",
    filePath,
    fileHash: "a".repeat(64),
    symbolName,
    startLine,
    endLine: startLine + 10,
    language: "typescript",
    content: `export function ${symbolName ?? "fn"}() {}`,
  };
}

function makeDeps(options: {
  repo?: Partial<RepositoryRecord>;
  totalChunks?: number;
  embeddedChunks?: number;
  vectorHits?: VectorSearchHit[];
  ftsHits?: FtsSearchHit[];
  embeddingProvider?: EmbeddingProvider;
  embeddingsKey?: string | null;
  googleKey?: string | null;
  embedQueryImpl?: EmbeddingsClient["embedQuery"];
}) {
  process.env.CREDENTIALS_ENCRYPTION_KEY ??= "55".repeat(32);
  const userId = "user_1";

  const repo: RepositoryRecord = {
    id: "22222222-2222-4222-8222-000000000001",
    userId,
    installationId: 5001,
    githubRepoId: 4201,
    owner: "octocat",
    name: "patch-pilot",
    defaultBranch: "main",
    lastIndexedCommit: "abc1234",
    embeddingProvider: "openai",
    embeddingModel: "text-embedding-3-small",
    status: "indexed",
    chunkCount: options.totalChunks ?? 3,
    createdAt: new Date("2026-04-01T12:00:00.000Z"),
    ...options.repo,
  };

  const repoStore = {
    async findRepositoryById(uid: string, rid: string) {
      return uid === repo.userId && rid === repo.id ? repo : null;
    },
  } as unknown as RepoStore;

  const chunkStore = {
    async countChunksByRepo() {
      return options.totalChunks ?? 3;
    },
    async countEmbeddedChunksByRepo() {
      return options.embeddedChunks ?? options.totalChunks ?? 3;
    },
    searchChunksByVector: vi.fn(async () => options.vectorHits ?? []),
    searchChunksByFts: vi.fn(async () => options.ftsHits ?? []),
  } as unknown as ChunkStore;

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

  const provider = options.embeddingProvider ?? "openai";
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

  const embeddingsClient: EmbeddingsClient = {
    embedTexts: vi.fn(),
    embedQuery:
      options.embedQueryImpl ??
      vi.fn(async () =>
        Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.05),
      ),
  };

  return {
    repo,
    repoStore,
    chunkStore,
    credRepo,
    prefRepo,
    embeddingsClient,
  };
}

describe("fuseHybridResults", () => {
  it("ranks chunks appearing in both vector and FTS lists above single-list #1 hits using RRF", () => {
    const chunkA = makeChunk("a", "src/a.ts", "onlyVectorTop");
    const chunkB = makeChunk("b", "src/b.ts", "bothListsRank2");
    const chunkC = makeChunk("c", "src/c.ts", "onlyFtsTop");

    const fused = fuseHybridResults(
      [
        { chunk: chunkA, cosineSimilarity: 0.92 },
        { chunk: chunkB, cosineSimilarity: 0.86 },
      ],
      [
        { chunk: chunkC, ftsScore: 0.75 },
        { chunk: chunkB, ftsScore: 0.62 },
      ],
    );

    expect(fused.map((item) => item.chunk.id)).toEqual(["b", "a", "c"]);

    // Verify exact RRF score math (k = 60):
    // b: 1/(60+2) + 1/(60+2) = 2/62
    // a: 1/(60+1) = 1/61
    // c: 1/(60+1) = 1/61
    expect(fused[0]?.rrfScore).toBeCloseTo(2 / (DEFAULT_RRF_K + 2), 10);
    expect(fused[0]?.vectorRank).toBe(2);
    expect(fused[0]?.ftsRank).toBe(2);
    expect(fused[0]?.cosineSimilarity).toBe(0.86);
    expect(fused[0]?.ftsScore).toBe(0.62);

    expect(fused[1]?.rrfScore).toBeCloseTo(1 / (DEFAULT_RRF_K + 1), 10);
    expect(fused[1]?.vectorRank).toBe(1);
    expect(fused[1]?.ftsRank).toBeNull();
  });

  it("respects the result limit and returns empty array when both candidate lists are empty", () => {
    expect(fuseHybridResults([], [])).toEqual([]);

    const hits: VectorSearchHit[] = [
      { chunk: makeChunk("1", "src/1.ts", "fn1"), cosineSimilarity: 0.9 },
      { chunk: makeChunk("2", "src/2.ts", "fn2"), cosineSimilarity: 0.8 },
      { chunk: makeChunk("3", "src/3.ts", "fn3"), cosineSimilarity: 0.7 },
    ];
    const limited = fuseHybridResults(hits, [], { limit: 2 });
    expect(limited).toHaveLength(2);
    expect(limited.map((r) => r.chunk.id)).toEqual(["1", "2"]);
  });
});

describe("hybridSearchRepository", () => {
  it("handles an empty index cleanly without calling the embeddings API", async () => {
    const deps = makeDeps({
      totalChunks: 0,
      embeddedChunks: 0,
      embeddingsKey: null,
    });

    const response = await hybridSearchRepository(deps, {
      userId: "user_1",
      repoId: deps.repo.id,
      query: "verify webhook signature",
    });

    expect(response.emptyIndex).toBe(true);
    expect(response.totalChunks).toBe(0);
    expect(response.results).toEqual([]);
    expect(deps.embeddingsClient.embedQuery).not.toHaveBeenCalled();
  });

  it("uses the repository's locked embedding provider and fuses pgvector + FTS hits", async () => {
    const chunkTop = makeChunk("c-auth", "src/auth.ts", "verifySession", 12);
    const chunkOther = makeChunk("c-db", "src/db.ts", "getDb", 1);

    const deps = makeDeps({
      repo: {
        embeddingProvider: "google",
        embeddingModel: "gemini-embedding-001",
      },
      // Even if workspace preference was changed or defaults to openai,
      // searching a Google-indexed repo uses its locked Google provider.
      embeddingProvider: "openai",
      googleKey: "AIzaSyLockedGoogleKey123",
      embeddingsKey: "sk-openai-unused",
      vectorHits: [
        { chunk: chunkOther, cosineSimilarity: 0.89 },
        { chunk: chunkTop, cosineSimilarity: 0.85 },
      ],
      ftsHits: [
        { chunk: chunkTop, ftsScore: 0.71 },
      ],
    });

    const response = await hybridSearchRepository(deps, {
      userId: "user_1",
      repoId: deps.repo.id,
      query: "verifySession",
      limit: 5,
    });

    expect(deps.embeddingsClient.embedQuery).toHaveBeenCalledWith({
      provider: "google",
      apiKey: "AIzaSyLockedGoogleKey123",
      query: "verifySession",
    });
    expect(response.emptyIndex).toBe(false);
    expect(response.embeddingProvider).toBe("google");
    expect(response.embeddingModel).toBe("gemini-embedding-001");
    expect(response.results[0]?.chunk.symbolName).toBe("verifySession");
    expect(response.results[0]?.vectorRank).toBe(2);
    expect(response.results[0]?.ftsRank).toBe(1);
  });

  it("surfaces clear, non-crashing errors for missing/invalid keys and bad inputs", async () => {
    const missingKeyDeps = makeDeps({
      repo: { embeddingProvider: "openai" },
      embeddingsKey: null,
    });
    await expect(
      hybridSearchRepository(missingKeyDeps, {
        userId: "user_1",
        repoId: missingKeyDeps.repo.id,
        query: "auth",
      }),
    ).rejects.toBeInstanceOf(EmbeddingsConfigurationError);

    const invalidKeyDeps = makeDeps({
      repo: { embeddingProvider: "openai" },
      embeddingsKey: "sk-invalid",
      embedQueryImpl: vi.fn(async () => {
        throw new EmbeddingsKeyError("OpenAI rejected your embeddings key.");
      }),
    });
    await expect(
      hybridSearchRepository(invalidKeyDeps, {
        userId: "user_1",
        repoId: invalidKeyDeps.repo.id,
        query: "auth",
      }),
    ).rejects.toBeInstanceOf(EmbeddingsKeyError);

    await expect(
      hybridSearchRepository(missingKeyDeps, {
        userId: "user_1",
        repoId: "not-a-uuid",
        query: "auth",
      }),
    ).rejects.toBeInstanceOf(RepositoryValidationError);

    await expect(
      hybridSearchRepository(missingKeyDeps, {
        userId: "other_user",
        repoId: missingKeyDeps.repo.id,
        query: "auth",
      }),
    ).rejects.toBeInstanceOf(RepositoryNotFoundError);
  });
});
