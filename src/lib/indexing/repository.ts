import { and, asc, count, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { codeChunks, repositories, type RepositoryStatus } from "@/db/schema";
import type { CodeChunkDraft } from "./chunker";

const FILE_DELETE_BATCH_SIZE = 200;
const CHUNK_INSERT_BATCH_SIZE = 200;
const DEFAULT_CHUNK_LIMIT = 50;
const MAX_CHUNK_LIMIT = 100;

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

export type ChunkStore = {
  setRepositoryIndexingStatus(
    repoId: string,
    status: RepositoryStatus,
    lastIndexedCommit?: string | null,
  ): Promise<void>;
  listFileHashesByRepo(repoId: string): Promise<Map<string, string>>;
  deleteChunksForFiles(repoId: string, filePaths: string[]): Promise<void>;
  insertChunks(repoId: string, chunks: CodeChunkDraft[]): Promise<void>;
  countChunksByRepo(repoId: string): Promise<number>;
  listRepoChunkFiles(repoId: string): Promise<RepoChunkFileSummary[]>;
  queryRepoChunks(
    repoId: string,
    query?: RepoChunkQuery,
  ): Promise<{ chunks: StoredCodeChunk[]; total: number }>;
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

export function createDrizzleChunkStore(db: Database): ChunkStore {
  return {
    async setRepositoryIndexingStatus(repoId, status, lastIndexedCommit) {
      const updateValues: {
        status: RepositoryStatus;
        lastIndexedCommit?: string | null;
      } = { status };

      if (lastIndexedCommit !== undefined) {
        updateValues.lastIndexedCommit = lastIndexedCommit;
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
      const conditions = [eq(codeChunks.repoId, repoId)];

      if (query.filePath) {
        conditions.push(eq(codeChunks.filePath, query.filePath));
      }

      if (query.language && query.language !== "all") {
        conditions.push(eq(codeChunks.language, query.language));
      }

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
  };
}

export function getChunkStore(): ChunkStore {
  return createDrizzleChunkStore(getDb());
}
