import { and, asc, count, desc, eq, gte, inArray, or } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import {
  prReviews,
  repositories,
  reviewFindings,
  type FindingCategory,
  type FindingSeverity,
  type RepositoryStatus,
  type ReviewStatus,
  type VerificationStatus,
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
  summary: string | null;
  errorMessage: string | null;
  totalTokens: number | null;
  estimatedCostUsd: string | null;
  durationMs: number | null;
  createdAt: Date;
};

export type ReviewFindingRecord = {
  id: string;
  reviewId: string;
  filePath: string;
  startLine: number;
  endLine: number;
  severity: FindingSeverity;
  category: FindingCategory;
  title: string;
  explanation: string;
  proposedDiff: string | null;
  verificationStatus: VerificationStatus;
  sandboxLogs: string | null;
  attempts: number;
};

export type CreateFindingInput = {
  filePath: string;
  startLine: number;
  endLine: number;
  severity: FindingSeverity;
  category: FindingCategory;
  title: string;
  explanation: string;
  proposedDiff?: string | null;
  verificationStatus?: VerificationStatus;
};

export type CompleteReviewInput = {
  reviewId: string;
  summary: string;
  totalTokens: number;
  estimatedCostUsd: string;
  durationMs: number;
  findings: readonly CreateFindingInput[];
};

export type FailReviewInput = {
  reviewId: string;
  errorMessage: string;
  durationMs?: number | null;
};

export type UpdateFindingVerificationInput = {
  findingId: string;
  verificationStatus: VerificationStatus;
  proposedDiff?: string | null;
  sandboxLogs?: string | null;
  attempts: number;
};

export type ReviewListItem = PrReviewRecord & {
  repoOwner: string;
  repoName: string;
  findingsCount: number;
};

export type ReviewDetailRecord = PrReviewRecord & {
  repoOwner: string;
  repoName: string;
  repoStatus: RepositoryStatus;
  repoLastIndexedCommit: string | null;
  findings: ReviewFindingRecord[];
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
  findById(reviewId: string): Promise<PrReviewRecord | null>;
  findUserReviewById(
    userId: string,
    reviewId: string,
  ): Promise<ReviewDetailRecord | null>;
  findByRepoPrCommit(
    repoId: string,
    prNumber: number,
    commitSha: string,
  ): Promise<PrReviewRecord | null>;
  createPendingReview(
    input: CreatePendingReviewInput,
  ): Promise<{ review: PrReviewRecord; created: boolean }>;
  markReviewRunning(reviewId: string): Promise<PrReviewRecord | null>;
  completeReviewWithFindings(
    input: CompleteReviewInput,
  ): Promise<{ review: PrReviewRecord; findings: ReviewFindingRecord[] }>;
  failReview(input: FailReviewInput): Promise<PrReviewRecord | null>;
  updateFindingVerification(
    input: UpdateFindingVerificationInput,
  ): Promise<ReviewFindingRecord | null>;
  listFindingsByReview(reviewId: string): Promise<ReviewFindingRecord[]>;
  listReviewsByUser(
    userId: string,
    options?: ListReviewsOptions,
  ): Promise<ReviewListItem[]>;
  countReviewsByUser(userId: string): Promise<number>;
  countVerifiedFindingsByUser?(userId: string): Promise<number>;
  findActiveDemoReviewByUser?(
    userId: string,
    since: Date,
  ): Promise<PrReviewRecord | null>;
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
  summary: prReviews.summary,
  errorMessage: prReviews.errorMessage,
  totalTokens: prReviews.totalTokens,
  estimatedCostUsd: prReviews.estimatedCostUsd,
  durationMs: prReviews.durationMs,
  createdAt: prReviews.createdAt,
};

const findingColumns = {
  id: reviewFindings.id,
  reviewId: reviewFindings.reviewId,
  filePath: reviewFindings.filePath,
  startLine: reviewFindings.startLine,
  endLine: reviewFindings.endLine,
  severity: reviewFindings.severity,
  category: reviewFindings.category,
  title: reviewFindings.title,
  explanation: reviewFindings.explanation,
  proposedDiff: reviewFindings.proposedDiff,
  verificationStatus: reviewFindings.verificationStatus,
  sandboxLogs: reviewFindings.sandboxLogs,
  attempts: reviewFindings.attempts,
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
    async findById(reviewId) {
      const [row] = await db
        .select(reviewColumns)
        .from(prReviews)
        .where(eq(prReviews.id, reviewId))
        .limit(1);

      return row ? normalizeReviewRow(row) : null;
    },

    async findUserReviewById(userId, reviewId) {
      const [row] = await db
        .select({
          ...reviewColumns,
          repoOwner: repositories.owner,
          repoName: repositories.name,
          repoStatus: repositories.status,
          repoLastIndexedCommit: repositories.lastIndexedCommit,
        })
        .from(prReviews)
        .innerJoin(repositories, eq(prReviews.repoId, repositories.id))
        .where(and(eq(prReviews.id, reviewId), eq(repositories.userId, userId)))
        .limit(1);

      if (!row) {
        return null;
      }

      const findings = await this.listFindingsByReview(row.id);

      return {
        ...normalizeReviewRow(row),
        repoOwner: row.repoOwner,
        repoName: row.repoName,
        repoStatus: row.repoStatus,
        repoLastIndexedCommit: row.repoLastIndexedCommit,
        findings,
      };
    },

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

    async markReviewRunning(reviewId) {
      const [updated] = await db
        .update(prReviews)
        .set({
          status: "running",
          errorMessage: null,
        })
        .where(eq(prReviews.id, reviewId))
        .returning(reviewColumns);

      return updated ? normalizeReviewRow(updated) : null;
    },

    async completeReviewWithFindings(input) {
      return db.transaction(async (tx) => {
        await tx
          .delete(reviewFindings)
          .where(eq(reviewFindings.reviewId, input.reviewId));

        let persistedFindings: ReviewFindingRecord[] = [];
        if (input.findings.length > 0) {
          persistedFindings = await tx
            .insert(reviewFindings)
            .values(
              input.findings.map((finding) => ({
                reviewId: input.reviewId,
                filePath: finding.filePath,
                startLine: finding.startLine,
                endLine: finding.endLine,
                severity: finding.severity,
                category: finding.category,
                title: finding.title,
                explanation: finding.explanation,
                proposedDiff: finding.proposedDiff ?? null,
                verificationStatus: finding.verificationStatus ?? "pending",
              })),
            )
            .returning(findingColumns);
        }

        const [updatedReview] = await tx
          .update(prReviews)
          .set({
            status: "completed",
            summary: input.summary,
            errorMessage: null,
            totalTokens: input.totalTokens,
            estimatedCostUsd: input.estimatedCostUsd,
            durationMs: input.durationMs,
          })
          .where(eq(prReviews.id, input.reviewId))
          .returning(reviewColumns);

        if (!updatedReview) {
          throw new Error(`PR review not found: ${input.reviewId}`);
        }

        return {
          review: normalizeReviewRow(updatedReview),
          findings: persistedFindings,
        };
      });
    },

    async failReview(input) {
      const [updated] = await db
        .update(prReviews)
        .set({
          status: "failed",
          errorMessage: input.errorMessage,
          ...(input.durationMs !== undefined
            ? { durationMs: input.durationMs }
            : {}),
        })
        .where(eq(prReviews.id, input.reviewId))
        .returning(reviewColumns);

      return updated ? normalizeReviewRow(updated) : null;
    },

    async updateFindingVerification(input) {
      const [updated] = await db
        .update(reviewFindings)
        .set({
          verificationStatus: input.verificationStatus,
          ...(input.proposedDiff !== undefined
            ? { proposedDiff: input.proposedDiff }
            : {}),
          ...(input.sandboxLogs !== undefined
            ? { sandboxLogs: input.sandboxLogs }
            : {}),
          attempts: input.attempts,
        })
        .where(eq(reviewFindings.id, input.findingId))
        .returning(findingColumns);

      return updated ?? null;
    },

    async listFindingsByReview(reviewId) {
      return db
        .select(findingColumns)
        .from(reviewFindings)
        .where(eq(reviewFindings.reviewId, reviewId))
        .orderBy(asc(reviewFindings.filePath), asc(reviewFindings.startLine));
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

    async countVerifiedFindingsByUser(userId) {
      const [row] = await db
        .select({ total: count() })
        .from(reviewFindings)
        .innerJoin(prReviews, eq(reviewFindings.reviewId, prReviews.id))
        .innerJoin(repositories, eq(prReviews.repoId, repositories.id))
        .where(
          and(
            eq(repositories.userId, userId),
            eq(reviewFindings.verificationStatus, "verified_pass"),
          ),
        );

      return Number(row?.total ?? 0);
    },

    async findActiveDemoReviewByUser(userId, since) {
      const [inProgressReview] = await db
        .select(reviewColumns)
        .from(prReviews)
        .innerJoin(repositories, eq(prReviews.repoId, repositories.id))
        .where(
          and(
            eq(repositories.userId, userId),
            eq(repositories.isDemo, true),
            gte(prReviews.createdAt, since),
            or(
              eq(prReviews.status, "pending"),
              eq(prReviews.status, "running"),
            ),
          ),
        )
        .orderBy(desc(prReviews.createdAt))
        .limit(1);

      if (inProgressReview) {
        return normalizeReviewRow(inProgressReview);
      }

      const [verifyingReview] = await db
        .select(reviewColumns)
        .from(prReviews)
        .innerJoin(repositories, eq(prReviews.repoId, repositories.id))
        .innerJoin(reviewFindings, eq(reviewFindings.reviewId, prReviews.id))
        .where(
          and(
            eq(repositories.userId, userId),
            eq(repositories.isDemo, true),
            gte(prReviews.createdAt, since),
            eq(prReviews.status, "completed"),
            eq(reviewFindings.verificationStatus, "pending"),
          ),
        )
        .orderBy(desc(prReviews.createdAt))
        .limit(1);

      return verifyingReview ? normalizeReviewRow(verifyingReview) : null;
    },
  };
}

export function getReviewStore(): ReviewStore {
  return createDrizzleReviewStore(getDb());
}
