import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { codeChunks, repositories, type RepositoryStatus } from "@/db/schema";
import {
  EMBEDDING_DIMENSIONS,
  type EmbeddingProvider,
} from "@/lib/credentials/providers";
import type { CodeChunkDraft } from "./chunker";

const FILE_DELETE_BATCH_SIZE = 200;
const CHUNK_INSERT_BATCH_SIZE = 200;
const DEFAULT_CHUNK_LIMIT = 50;
const MAX_CHUNK_LIMIT = 100;
const DEFAULT_SEARCH_CANDIDATE_LIMIT = 40;

export type CodeChunkInsert = CodeChunkDraft & {
  embedding?: number[] | null;
};

export type StoredCodeChunk = {
  id: string;
  repoId: string;
  filePath: string;
  fileHash: string;
  symbolName: string | null;
  startLine: number;
  endLine: number;
  language: string;
  content: string;
};

export type VectorSearchHit = {
  chunk: StoredCodeChunk;
  cosineSimilarity: number;
};

export type FtsSearchHit = {
  chunk: StoredCodeChunk;
  ftsScore: number;
};

export type RepoChunkFileSummary = {
  filePath: string;
  fileHash: string;
  language: string;
  chunkCount: number;
};

export type RepoChunkQuery = {
  q?: string;
  language?: string;
  filePath?: string;
  limit?: number;
  offset?: number;
};

export type HybridCandidateOptions = {
  limit?: number;
  language?: string;
  filePath?: string;
};

export type RepositoryEmbeddingMeta = {
  embeddingProvider: EmbeddingProvider | null;
  embeddingModel: string | null;
};

export type ChunkStore = {
  setRepositoryIndexingStatus(
    repoId: string,
    status: RepositoryStatus,
    lastIndexedCommit?: string | null,
    embeddingMeta?: RepositoryEmbeddingMeta,
  ): Promise<void>;
  listFileHashesByRepo(repoId: string): Promise<Map<string, string>>;
  listFilesMissingEmbeddings?(repoId: string): Promise<string[]>;
  deleteChunksForFiles(repoId: string, filePaths: string[]): Promise<void>;
  deleteAllChunksForRepo?(repoId: string): Promise<void>;
  insertChunks(repoId: string, chunks: CodeChunkInsert[]): Promise<void>;
  countChunksByRepo(repoId: string): Promise<number>;
  countEmbeddedChunksByRepo?(repoId: string): Promise<number>;
  listRepoChunkFiles(repoId: string): Promise<RepoChunkFileSummary[]>;
  queryRepoChunks(
    repoId: string,
    query?: RepoChunkQuery,
  ): Promise<{ chunks: StoredCodeChunk[]; total: number }>;
  searchChunksByVector?(
    repoId: string,
    queryEmbedding: number[],
    options?: HybridCandidateOptions,
  ): Promise<VectorSearchHit[]>;
  searchChunksByFts?(
    repoId: string,
    query: string,
    options?: HybridCandidateOptions,
  ): Promise<FtsSearchHit[]>;
};

const chunkColumns = {
  id: codeChunks.id,
  repoId: codeChunks.repoId,
  filePath: codeChunks.filePath,
  fileHash: codeChunks.fileHash,
  symbolName: codeChunks.symbolName,
  startLine: codeChunks.startLine,
  endLine: codeChunks.endLine,
  language: codeChunks.language,
  content: codeChunks.content,
};

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function buildFilterConditions(
  repoId: string,
  options?: { language?: string; filePath?: string },
) {
  const conditions = [eq(codeChunks.repoId, repoId)];
  if (options?.filePath) {
    conditions.push(eq(codeChunks.filePath, options.filePath));
  }
  if (options?.language && options.language !== "all") {
    conditions.push(eq(codeChunks.language, options.language));
  }
  return conditions;
}

function toVectorLiteral(embedding: number[]): string {
  if (embedding.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Expected ${EMBEDDING_DIMENSIONS}-dim vector, received ${embedding.length}.`,
    );
  }
  for (let i = 0; i < embedding.length; i += 1) {
    if (!Number.isFinite(embedding[i])) {
      throw new Error("Embedding vector contains a non-finite number.");
    }
  }
  return `[${embedding.join(",")}]`;
}

export function createDrizzleChunkStore(db: Database): ChunkStore {
  return {
    async setRepositoryIndexingStatus(
      repoId,
      status,
      lastIndexedCommit,
      embeddingMeta,
    ) {
      const updateValues: {
        status: RepositoryStatus;
        lastIndexedCommit?: string | null;
        embeddingProvider?: EmbeddingProvider | null;
        embeddingModel?: string | null;
      } = { status };

      if (lastIndexedCommit !== undefined) {
        updateValues.lastIndexedCommit = lastIndexedCommit;
      }
      if (embeddingMeta !== undefined) {
        updateValues.embeddingProvider = embeddingMeta.embeddingProvider;
        updateValues.embeddingModel = embeddingMeta.embeddingModel;
      }

      await db
        .update(repositories)
        .set(updateValues)
        .where(eq(repositories.id, repoId));
    },

    async listFileHashesByRepo(repoId) {
      const rows = await db
        .selectDistinct({
          filePath: codeChunks.filePath,
          fileHash: codeChunks.fileHash,
        })
        .from(codeChunks)
        .where(eq(codeChunks.repoId, repoId));

      return new Map(rows.map((row) => [row.filePath, row.fileHash]));
    },

    async listFilesMissingEmbeddings(repoId) {
      const rows = await db
        .selectDistinct({
          filePath: codeChunks.filePath,
        })
        .from(codeChunks)
        .where(
          and(eq(codeChunks.repoId, repoId), isNull(codeChunks.embedding)),
        );

      return rows.map((row) => row.filePath);
    },

    async deleteChunksForFiles(repoId, filePaths) {
      if (filePaths.length === 0) return;

      for (let i = 0; i < filePaths.length; i += FILE_DELETE_BATCH_SIZE) {
        const batch = filePaths.slice(i, i + FILE_DELETE_BATCH_SIZE);
        await db
          .delete(codeChunks)
          .where(
            and(
              eq(codeChunks.repoId, repoId),
              inArray(codeChunks.filePath, batch),
            ),
          );
      }
    },

    async deleteAllChunksForRepo(repoId) {
      await db.delete(codeChunks).where(eq(codeChunks.repoId, repoId));
    },

    async insertChunks(repoId, chunks) {
      if (chunks.length === 0) return;

      for (let i = 0; i < chunks.length; i += CHUNK_INSERT_BATCH_SIZE) {
        const batch = chunks.slice(i, i + CHUNK_INSERT_BATCH_SIZE);
        await db.insert(codeChunks).values(
          batch.map((chunk) => ({
            repoId,
            filePath: chunk.filePath,
            fileHash: chunk.fileHash,
            symbolName: chunk.symbolName,
            startLine: chunk.startLine,
            endLine: chunk.endLine,
            language: chunk.language,
            content: chunk.content,
            embedding: chunk.embedding ?? null,
          })),
        );
      }
    },

    async countChunksByRepo(repoId) {
      const [row] = await db
        .select({ total: count() })
        .from(codeChunks)
        .where(eq(codeChunks.repoId, repoId));

      return Number(row?.total ?? 0);
    },

    async countEmbeddedChunksByRepo(repoId) {
      const [row] = await db
        .select({ total: count() })
        .from(codeChunks)
        .where(
          and(eq(codeChunks.repoId, repoId), isNotNull(codeChunks.embedding)),
        );

      return Number(row?.total ?? 0);
    },

    async listRepoChunkFiles(repoId) {
      const rows = await db
        .select({
          filePath: codeChunks.filePath,
          fileHash: sql<string>`min(${codeChunks.fileHash})`,
          language: sql<string>`min(${codeChunks.language})`,
          chunkCount: count(),
        })
        .from(codeChunks)
        .where(eq(codeChunks.repoId, repoId))
        .groupBy(codeChunks.filePath)
        .orderBy(asc(codeChunks.filePath));

      return rows.map((row) => ({
        filePath: row.filePath,
        fileHash: row.fileHash,
        language: row.language,
        chunkCount: Number(row.chunkCount),
      }));
    },

    async queryRepoChunks(repoId, query = {}) {
      const conditions = buildFilterConditions(repoId, query);

      if (query.q?.trim()) {
        const pattern = `%${escapeLikePattern(query.q.trim())}%`;
        const searchCondition = or(
          ilike(codeChunks.filePath, pattern),
          ilike(codeChunks.symbolName, pattern),
        );
        if (searchCondition) {
          conditions.push(searchCondition);
        }
      }

      const whereClause = and(...conditions);
      const limit = Math.min(
        MAX_CHUNK_LIMIT,
        Math.max(1, query.limit ?? DEFAULT_CHUNK_LIMIT),
      );
      const offset = Math.max(0, query.offset ?? 0);

      const [totalRow, rows] = await Promise.all([
        db
          .select({ total: count() })
          .from(codeChunks)
          .where(whereClause)
          .then((res) => res[0]),
        db
          .select(chunkColumns)
          .from(codeChunks)
          .where(whereClause)
          .orderBy(asc(codeChunks.filePath), asc(codeChunks.startLine))
          .limit(limit)
          .offset(offset),
      ]);

      return {
        total: Number(totalRow?.total ?? 0),
        chunks: rows,
      };
    },

    async searchChunksByVector(repoId, queryEmbedding, options = {}) {
      const vectorLiteral = toVectorLiteral(queryEmbedding);
      const candidateLimit = Math.min(
        MAX_CHUNK_LIMIT,
        Math.max(1, options.limit ?? DEFAULT_SEARCH_CANDIDATE_LIMIT),
      );
      const distanceExpr = sql<number>`(${codeChunks.embedding} <=> ${vectorLiteral}::vector)`;
      const similarityExpr = sql<number>`1 - (${codeChunks.embedding} <=> ${vectorLiteral}::vector)`;

      const rows = await db
        .select({
          ...chunkColumns,
          cosineSimilarity: similarityExpr,
        })
        .from(codeChunks)
        .where(
          and(
            ...buildFilterConditions(repoId, options),
            isNotNull(codeChunks.embedding),
          ),
        )
        .orderBy(asc(distanceExpr), asc(codeChunks.filePath), asc(codeChunks.startLine))
        .limit(candidateLimit);

      return rows.map(({ cosineSimilarity, ...chunk }) => ({
        chunk,
        cosineSimilarity: Number(cosineSimilarity),
      }));
    },

    async searchChunksByFts(repoId, query, options = {}) {
      const trimmed = query.trim();
      if (!trimmed) {
        return [];
      }

      const candidateLimit = Math.min(
        MAX_CHUNK_LIMIT,
        Math.max(1, options.limit ?? DEFAULT_SEARCH_CANDIDATE_LIMIT),
      );
      const tsQuery = sql`websearch_to_tsquery('english', ${trimmed})`;
      const rankExpr = sql<number>`ts_rank(${codeChunks.fts}, ${tsQuery})`;

      const rows = await db
        .select({
          ...chunkColumns,
          ftsScore: rankExpr,
        })
        .from(codeChunks)
        .where(
          and(
            ...buildFilterConditions(repoId, options),
            sql`${codeChunks.fts} @@ ${tsQuery}`,
          ),
        )
        .orderBy(desc(rankExpr), asc(codeChunks.filePath), asc(codeChunks.startLine))
        .limit(candidateLimit);

      return rows.map(({ ftsScore, ...chunk }) => ({
        chunk,
        ftsScore: Number(ftsScore),
      }));
    },
  };
}

export function getChunkStore(): ChunkStore {
  return createDrizzleChunkStore(getDb());
}
