import { and, count, desc, eq, inArray } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import {
  prReviews,
  repositories,
  reviewFindings,
  type ReviewStatus,
} from "@/db/schema";
import type { ParsedDiffFile } from "./diff-parser";

export type PrReviewRecord = {
  id: string;
  repoId: string;
  prNumber: number;
  prTitle: string;
  commitSha: string;
  deliveryId: string | null;
  baseBranch: string | null;
  headBranch: string | null;
  prUrl: string | null;
  changedFiles: ParsedDiffFile[];
  status: ReviewStatus;
  totalTokens: number | null;
  estimatedCostUsd: string | null;
  durationMs: number | null;
  createdAt: Date;
};

export type ReviewListItem = PrReviewRecord & {
  repoOwner: string;
  repoName: string;
  findingsCount: number;
};

export type CreatePendingReviewInput = {
  repoId: string;
  prNumber: number;
  prTitle: string;
  commitSha: string;
  deliveryId?: string | null;
  baseBranch?: string | null;
  headBranch?: string | null;
  prUrl?: string | null;
  changedFiles: ParsedDiffFile[];
};

export type ListReviewsOptions = {
  repoId?: string;
  status?: ReviewStatus;
  limit?: number;
};

export type ReviewStore = {
  findByRepoPrCommit(
    repoId: string,
    prNumber: number,
    commitSha: string,
  ): Promise<PrReviewRecord | null>;
  createPendingReview(
    input: CreatePendingReviewInput,
  ): Promise<{ review: PrReviewRecord; created: boolean }>;
  listReviewsByUser(
    userId: string,
    options?: ListReviewsOptions,
  ): Promise<ReviewListItem[]>;
  countReviewsByUser(userId: string): Promise<number>;
};

const reviewColumns = {
  id: prReviews.id,
  repoId: prReviews.repoId,
  prNumber: prReviews.prNumber,
  prTitle: prReviews.prTitle,
  commitSha: prReviews.commitSha,
  deliveryId: prReviews.deliveryId,
  baseBranch: prReviews.baseBranch,
  headBranch: prReviews.headBranch,
  prUrl: prReviews.prUrl,
  changedFiles: prReviews.changedFiles,
  status: prReviews.status,
  totalTokens: prReviews.totalTokens,
  estimatedCostUsd: prReviews.estimatedCostUsd,
  durationMs: prReviews.durationMs,
  createdAt: prReviews.createdAt,
};

type RawReviewRow = Omit<PrReviewRecord, "changedFiles"> & {
  changedFiles: ParsedDiffFile[] | null;
};

function normalizeReviewRow(row: RawReviewRow): PrReviewRecord {
  return {
    ...row,
    changedFiles: Array.isArray(row.changedFiles) ? row.changedFiles : [],
  };
}

export function createDrizzleReviewStore(db: Database): ReviewStore {
  return {
    async findByRepoPrCommit(repoId, prNumber, commitSha) {
      const [row] = await db
        .select(reviewColumns)
        .from(prReviews)
        .where(
          and(
            eq(prReviews.repoId, repoId),
            eq(prReviews.prNumber, prNumber),
            eq(prReviews.commitSha, commitSha),
          ),
        )
        .limit(1);

      return row ? normalizeReviewRow(row) : null;
    },

    async createPendingReview(input) {
      const [inserted] = await db
        .insert(prReviews)
        .values({
          repoId: input.repoId,
          prNumber: input.prNumber,
          prTitle: input.prTitle,
          commitSha: input.commitSha,
          deliveryId: input.deliveryId ?? null,
          baseBranch: input.baseBranch ?? null,
          headBranch: input.headBranch ?? null,
          prUrl: input.prUrl ?? null,
          changedFiles: input.changedFiles,
          status: "pending",
        })
        .onConflictDoNothing({
          target: [prReviews.repoId, prReviews.prNumber, prReviews.commitSha],
        })
        .returning(reviewColumns);

      if (inserted) {
        return { review: normalizeReviewRow(inserted), created: true };
      }

      const existing = await this.findByRepoPrCommit(
        input.repoId,
        input.prNumber,
        input.commitSha,
      );
      if (!existing) {
        throw new Error("Failed to create or retrieve PR review record");
      }

      return { review: existing, created: false };
    },

    async listReviewsByUser(userId, options = {}) {
      const conditions = [eq(repositories.userId, userId)];
      if (options.repoId) {
        conditions.push(eq(prReviews.repoId, options.repoId));
      }
      if (options.status) {
        conditions.push(eq(prReviews.status, options.status));
      }

      const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);

      const rows = await db
        .select({
          ...reviewColumns,
          repoOwner: repositories.owner,
          repoName: repositories.name,
        })
        .from(prReviews)
        .innerJoin(repositories, eq(prReviews.repoId, repositories.id))
        .where(and(...conditions))
        .orderBy(desc(prReviews.createdAt))
        .limit(limit);

      if (rows.length === 0) {
        return [];
      }

      const findingCounts = await db
        .select({
          reviewId: reviewFindings.reviewId,
          total: count(),
        })
        .from(reviewFindings)
        .where(
          inArray(
            reviewFindings.reviewId,
            rows.map((row) => row.id),
          ),
        )
        .groupBy(reviewFindings.reviewId);

      const countMap = new Map(
        findingCounts.map((entry) => [entry.reviewId, Number(entry.total)]),
      );

      return rows.map((row) => ({
        ...normalizeReviewRow(row),
        repoOwner: row.repoOwner,
        repoName: row.repoName,
        findingsCount: countMap.get(row.id) ?? 0,
      }));
    },

    async countReviewsByUser(userId) {
      const [row] = await db
        .select({ total: count() })
        .from(prReviews)
        .innerJoin(repositories, eq(prReviews.repoId, repositories.id))
        .where(eq(repositories.userId, userId));

      return Number(row?.total ?? 0);
    },
  };
}

export function getReviewStore(): ReviewStore {
  return createDrizzleReviewStore(getDb());
}
