import type { AiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { resolveActiveEmbeddingConfig } from "@/lib/credentials/preferences-service";
import type { EmbeddingProvider } from "@/lib/credentials/providers";
import type { CredentialRepository } from "@/lib/credentials/repository";
import {
  EmbeddingsConfigurationError,
  missingEmbeddingsKeyMessage,
  type EmbeddingsClient,
} from "@/lib/embeddings/client";
import type {
  ChunkStore,
  FtsSearchHit,
  StoredCodeChunk,
  VectorSearchHit,
} from "@/lib/indexing/repository";
import type { RepoStore } from "@/lib/repos/repository";
import {
  RepositoryNotFoundError,
  RepositoryValidationError,
  isValidUuid,
  toPublicRepository,
  type PublicRepository,
} from "@/lib/repos/service";

export const DEFAULT_RRF_K = 60;
export const DEFAULT_SEARCH_LIMIT = 10;
export const MAX_SEARCH_LIMIT = 30;
export const MIN_SEARCH_CANDIDATES = 40;
const MAX_QUERY_LENGTH = 2_000;

export type HybridSearchResult = {
  chunk: StoredCodeChunk;
  rrfScore: number;
  vectorRank: number | null;
  ftsRank: number | null;
  cosineSimilarity: number | null;
  ftsScore: number | null;
};

export type HybridSearchResponse = {
  repository: PublicRepository;
  query: string;
  embeddingProvider: EmbeddingProvider | null;
  embeddingModel: string | null;
  totalChunks: number;
  embeddedChunks: number;
  emptyIndex: boolean;
  results: HybridSearchResult[];
};

export type HybridSearchDeps = {
  repoStore: RepoStore;
  chunkStore: ChunkStore;
  credRepo: CredentialRepository;
  prefRepo: AiPreferencesRepository;
  embeddingsClient: EmbeddingsClient;
  allowPlatformFallback?: boolean;
};

/**
 * Fuses pgvector cosine similarity candidates and Postgres full-text search
 * candidates via Reciprocal Rank Fusion: sum_r 1 / (k + rank_r).
 */
export function fuseHybridResults(
  vectorHits: readonly VectorSearchHit[],
  ftsHits: readonly FtsSearchHit[],
  options: { k?: number; limit?: number } = {},
): HybridSearchResult[] {
  const k = options.k ?? DEFAULT_RRF_K;
  const limit = Math.min(
    MAX_SEARCH_LIMIT,
    Math.max(1, options.limit ?? DEFAULT_SEARCH_LIMIT),
  );

  const byChunkId = new Map<string, HybridSearchResult>();

  vectorHits.forEach((hit, idx) => {
    const rank = idx + 1;
    const contribution = 1 / (k + rank);
    const existing = byChunkId.get(hit.chunk.id);

    if (existing) {
      existing.rrfScore += contribution;
      existing.vectorRank = rank;
      existing.cosineSimilarity = hit.cosineSimilarity;
    } else {
      byChunkId.set(hit.chunk.id, {
        chunk: hit.chunk,
        rrfScore: contribution,
        vectorRank: rank,
        ftsRank: null,
        cosineSimilarity: hit.cosineSimilarity,
        ftsScore: null,
      });
    }
  });

  ftsHits.forEach((hit, idx) => {
    const rank = idx + 1;
    const contribution = 1 / (k + rank);
    const existing = byChunkId.get(hit.chunk.id);

    if (existing) {
      existing.rrfScore += contribution;
      existing.ftsRank = rank;
      existing.ftsScore = hit.ftsScore;
    } else {
      byChunkId.set(hit.chunk.id, {
        chunk: hit.chunk,
        rrfScore: contribution,
        vectorRank: null,
        ftsRank: rank,
        cosineSimilarity: null,
        ftsScore: hit.ftsScore,
      });
    }
  });

  const fused = [...byChunkId.values()];
  fused.sort((left, right) => {
    const diff = right.rrfScore - left.rrfScore;
    if (Math.abs(diff) > 1e-12) {
      return diff;
    }

    const leftBoth = left.vectorRank !== null && left.ftsRank !== null ? 1 : 0;
    const rightBoth =
      right.vectorRank !== null && right.ftsRank !== null ? 1 : 0;
    if (leftBoth !== rightBoth) {
      return rightBoth - leftBoth;
    }

    const simDiff =
      (right.cosineSimilarity ?? -Infinity) -
      (left.cosineSimilarity ?? -Infinity);
    if (Math.abs(simDiff) > 1e-12) {
      return simDiff;
    }

    return (
      left.chunk.filePath.localeCompare(right.chunk.filePath) ||
      left.chunk.startLine - right.chunk.startLine
    );
  });

  return fused.slice(0, limit);
}

export async function hybridSearchRepository(
  deps: HybridSearchDeps,
  input: {
    userId: string;
    repoId: string;
    query: unknown;
    limit?: number;
    language?: string;
    filePath?: string;
  },
): Promise<HybridSearchResponse> {
  if (!isValidUuid(input.repoId)) {
    throw new RepositoryValidationError("Invalid repository id.");
  }

  if (typeof input.query !== "string" || !input.query.trim()) {
    throw new RepositoryValidationError("Search query is required.");
  }

  const trimmedQuery = input.query.trim();
  if (trimmedQuery.length > MAX_QUERY_LENGTH) {
    throw new RepositoryValidationError(
      `Search query must be ${MAX_QUERY_LENGTH} characters or fewer.`,
    );
  }

  const repo = await deps.repoStore.findRepositoryById(
    input.userId,
    input.repoId,
  );
  if (!repo) {
    throw new RepositoryNotFoundError("Repository not found.");
  }

  const totalChunks = await deps.chunkStore.countChunksByRepo(repo.id);
  const publicRepo = {
    ...toPublicRepository(repo),
    chunkCount: totalChunks,
  };

  if (totalChunks === 0) {
    return {
      repository: publicRepo,
      query: trimmedQuery,
      embeddingProvider: repo.embeddingProvider ?? null,
      embeddingModel: repo.embeddingModel ?? null,
      totalChunks: 0,
      embeddedChunks: 0,
      emptyIndex: true,
      results: [],
    };
  }

  const embeddedChunks =
    (await deps.chunkStore.countEmbeddedChunksByRepo?.(repo.id)) ?? totalChunks;

  if (embeddedChunks === 0) {
    throw new EmbeddingsConfigurationError(
      "This repository has chunks without vector embeddings. Re-index the repository to enable hybrid search.",
    );
  }

  const resolvedConfig = await resolveActiveEmbeddingConfig(
    deps.credRepo,
    deps.prefRepo,
    input.userId,
    {
      overrideProvider: repo.embeddingProvider,
      allowPlatformFallback: deps.allowPlatformFallback,
    },
  );

  if (!resolvedConfig.apiKey) {
    throw new EmbeddingsConfigurationError(
      missingEmbeddingsKeyMessage(resolvedConfig.embeddingProvider),
    );
  }

  const limit = Math.min(
    MAX_SEARCH_LIMIT,
    Math.max(1, input.limit ?? DEFAULT_SEARCH_LIMIT),
  );
  const candidateLimit = Math.max(MIN_SEARCH_CANDIDATES, limit * 4);

  const queryVector = await deps.embeddingsClient.embedQuery({
    provider: resolvedConfig.embeddingProvider,
    apiKey: resolvedConfig.apiKey,
    query: trimmedQuery,
  });

  if (
    !deps.chunkStore.searchChunksByVector ||
    !deps.chunkStore.searchChunksByFts
  ) {
    throw new Error("Chunk store does not implement hybrid search queries.");
  }

  const [vectorHits, ftsHits] = await Promise.all([
    deps.chunkStore.searchChunksByVector(repo.id, queryVector, {
      limit: candidateLimit,
      language: input.language,
      filePath: input.filePath,
    }),
    deps.chunkStore.searchChunksByFts(repo.id, trimmedQuery, {
      limit: candidateLimit,
      language: input.language,
      filePath: input.filePath,
    }),
  ]);

  const results = fuseHybridResults(vectorHits, ftsHits, { limit });

  return {
    repository: publicRepo,
    query: trimmedQuery,
    embeddingProvider:
      repo.embeddingProvider ?? resolvedConfig.embeddingProvider,
    embeddingModel: repo.embeddingModel ?? resolvedConfig.embeddingModel,
    totalChunks,
    embeddedChunks,
    emptyIndex: false,
    results,
  };
}
