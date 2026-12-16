import { and, count, desc, eq, inArray } from "drizzle-orm";
import type { EmbeddingProvider } from "@/lib/credentials/types";
import { getDb, type Database } from "@/db";
import {
  account,
  codeChunks,
  githubInstallations,
  repositories,
  type RepositoryStatus,
} from "@/db/schema";

export type InstallationRecord = {
  id: string;
  userId: string;
  installationId: number;
  accountLogin: string;
  accountType: string;
  repositorySelection: string;
  createdAt: Date;
  updatedAt: Date;
};

export type UpsertInstallationInput = {
  installationId: number;
  accountLogin: string;
  accountType: string;
  repositorySelection: string;
};

export type RepositoryRecord = {
  id: string;
  userId: string;
  installationId: number | null;
  githubRepoId: number;
  owner: string;
  name: string;
  defaultBranch: string;
  lastIndexedCommit: string | null;
  embeddingProvider: EmbeddingProvider | null;
  embeddingModel: string | null;
  isDemo?: boolean;
  status: RepositoryStatus;
  chunkCount: number;
  createdAt: Date;
};

export type CreateRepositoryInput = {
  userId: string;
  installationId: number | null;
  githubRepoId: number;
  owner: string;
  name: string;
  defaultBranch: string;
  isDemo?: boolean;
  status?: RepositoryStatus;
};

export type RepoStore = {
  listInstallations(userId: string): Promise<InstallationRecord[]>;
  findInstallation(
    userId: string,
    installationId: number,
  ): Promise<InstallationRecord | null>;
  upsertInstallation(
    userId: string,
    input: UpsertInstallationInput,
  ): Promise<InstallationRecord>;
  deleteInstallation(userId: string, installationId: number): Promise<boolean>;
  findUserGitHubAccountId(userId: string): Promise<string | null>;
  listRepositories(userId: string): Promise<RepositoryRecord[]>;
  countRepositories(userId: string): Promise<number>;
  findRepositoryById(
    userId: string,
    repoId: string,
  ): Promise<RepositoryRecord | null>;
  findRepositoryByOwnerName(
    owner: string,
    name: string,
  ): Promise<RepositoryRecord | null>;
  findRepositoryByGithubId?(
    githubRepoId: number,
  ): Promise<RepositoryRecord | null>;
  findDemoRepositoryByUser?(userId: string): Promise<RepositoryRecord | null>;
  createRepository(input: CreateRepositoryInput): Promise<RepositoryRecord>;
  deleteRepository(userId: string, repoId: string): Promise<boolean>;
};

const installationColumns = {
  id: githubInstallations.id,
  userId: githubInstallations.userId,
  installationId: githubInstallations.installationId,
  accountLogin: githubInstallations.accountLogin,
  accountType: githubInstallations.accountType,
  repositorySelection: githubInstallations.repositorySelection,
  createdAt: githubInstallations.createdAt,
  updatedAt: githubInstallations.updatedAt,
};

const repositoryColumns = {
  id: repositories.id,
  userId: repositories.userId,
  installationId: repositories.installationId,
  githubRepoId: repositories.githubRepoId,
  owner: repositories.owner,
  name: repositories.name,
  defaultBranch: repositories.defaultBranch,
  lastIndexedCommit: repositories.lastIndexedCommit,
  embeddingProvider: repositories.embeddingProvider,
  embeddingModel: repositories.embeddingModel,
  isDemo: repositories.isDemo,
  status: repositories.status,
  createdAt: repositories.createdAt,
};

type RawRepositoryRow = Omit<RepositoryRecord, "chunkCount">;

async function attachChunkCounts(
  db: Database,
  rows: RawRepositoryRow[],
): Promise<RepositoryRecord[]> {
  if (rows.length === 0) {
    return [];
  }

  const countRows = await db
    .select({
      repoId: codeChunks.repoId,
      total: count(),
    })
    .from(codeChunks)
    .where(
      inArray(
        codeChunks.repoId,
        rows.map((row) => row.id),
      ),
    )
    .groupBy(codeChunks.repoId);

  const countMap = new Map(
    countRows.map((entry) => [entry.repoId, Number(entry.total)]),
  );

  return rows.map((row) => ({
    ...row,
    chunkCount: countMap.get(row.id) ?? 0,
  }));
}

export function createDrizzleRepoStore(db: Database): RepoStore {
  return {
    async listInstallations(userId) {
      return db
        .select(installationColumns)
        .from(githubInstallations)
        .where(eq(githubInstallations.userId, userId))
        .orderBy(desc(githubInstallations.updatedAt));
    },

    async findInstallation(userId, installationId) {
      const [record] = await db
        .select(installationColumns)
        .from(githubInstallations)
        .where(
          and(
            eq(githubInstallations.userId, userId),
            eq(githubInstallations.installationId, installationId),
          ),
        )
        .limit(1);

      return record ?? null;
    },

    async upsertInstallation(userId, input) {
      const now = new Date();
      const [record] = await db
        .insert(githubInstallations)
        .values({
          userId,
          installationId: input.installationId,
          accountLogin: input.accountLogin,
          accountType: input.accountType,
          repositorySelection: input.repositorySelection,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            githubInstallations.userId,
            githubInstallations.installationId,
          ],
          set: {
            accountLogin: input.accountLogin,
            accountType: input.accountType,
            repositorySelection: input.repositorySelection,
            updatedAt: now,
          },
        })
        .returning(installationColumns);

      if (!record) {
        throw new Error("Failed to store GitHub App installation");
      }

      return record;
    },

    async deleteInstallation(userId, installationId) {
      const removed = await db
        .delete(githubInstallations)
        .where(
          and(
            eq(githubInstallations.userId, userId),
            eq(githubInstallations.installationId, installationId),
          ),
        )
        .returning({ id: githubInstallations.id });

      return removed.length > 0;
    },

    async findUserGitHubAccountId(userId) {
      const [record] = await db
        .select({ accountId: account.accountId })
        .from(account)
        .where(
          and(
            eq(account.userId, userId),
            eq(account.providerId, "github"),
          ),
        )
        .limit(1);

      return record?.accountId ?? null;
    },

    async listRepositories(userId) {
      const rows = await db
        .select(repositoryColumns)
        .from(repositories)
        .where(eq(repositories.userId, userId))
        .orderBy(desc(repositories.createdAt));

      return attachChunkCounts(db, rows);
    },

    async countRepositories(userId) {
      const [row] = await db
        .select({ total: count() })
        .from(repositories)
        .where(eq(repositories.userId, userId));

      return Number(row?.total ?? 0);
    },

    async findRepositoryById(userId, repoId) {
      const [record] = await db
        .select(repositoryColumns)
        .from(repositories)
        .where(
          and(eq(repositories.userId, userId), eq(repositories.id, repoId)),
        )
        .limit(1);

      if (!record) return null;
      const [withCount] = await attachChunkCounts(db, [record]);
      return withCount ?? null;
    },

    async findRepositoryByOwnerName(owner, name) {
      const [record] = await db
        .select(repositoryColumns)
        .from(repositories)
        .where(
          and(
            eq(repositories.owner, owner),
            eq(repositories.name, name),
            eq(repositories.isDemo, false),
          ),
        )
        .limit(1);

      if (!record) return null;
      const [withCount] = await attachChunkCounts(db, [record]);
      return withCount ?? null;
    },

    async findRepositoryByGithubId(githubRepoId) {
      const [record] = await db
        .select(repositoryColumns)
        .from(repositories)
        .where(
          and(
            eq(repositories.githubRepoId, githubRepoId),
            eq(repositories.isDemo, false),
          ),
        )
        .limit(1);

      if (!record) return null;
      const [withCount] = await attachChunkCounts(db, [record]);
      return withCount ?? null;
    },

    async findDemoRepositoryByUser(userId) {
      const [record] = await db
        .select(repositoryColumns)
        .from(repositories)
        .where(
          and(eq(repositories.userId, userId), eq(repositories.isDemo, true)),
        )
        .orderBy(desc(repositories.createdAt))
        .limit(1);

      if (!record) return null;
      const [withCount] = await attachChunkCounts(db, [record]);
      return withCount ?? null;
    },

    async createRepository(input) {
      const [record] = await db
        .insert(repositories)
        .values({
          userId: input.userId,
          installationId: input.installationId,
          githubRepoId: input.githubRepoId,
          owner: input.owner,
          name: input.name,
          defaultBranch: input.defaultBranch,
          isDemo: input.isDemo ?? false,
          status: input.status ?? "pending",
        })
        .returning(repositoryColumns);

      if (!record) {
        throw new Error("Failed to connect repository");
      }

      return { ...record, chunkCount: 0 };
    },

    async deleteRepository(userId, repoId) {
      const removed = await db
        .delete(repositories)
        .where(
          and(eq(repositories.userId, userId), eq(repositories.id, repoId)),
        )
        .returning({ id: repositories.id });

      return removed.length > 0;
    },
  };
}

export function getRepoStore(): RepoStore {
  return createDrizzleRepoStore(getDb());
}
