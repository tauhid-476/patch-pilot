import type { ReviewStatus } from "@/db/schema";
import {
  summarizeParsedDiff,
  type DiffSummary,
  type ParsedDiffFile,
} from "./diff-parser";
import type {
  ListReviewsOptions,
  ReviewListItem,
  ReviewStore,
} from "./repository";

export type PublicReview = {
  id: string;
  repoId: string;
  repoOwner: string;
  repoName: string;
  repoFullName: string;
  prNumber: number;
  prTitle: string;
  commitSha: string;
  deliveryId: string | null;
  baseBranch: string | null;
  headBranch: string | null;
  prUrl: string | null;
  status: ReviewStatus;
  summary: string | null;
  errorMessage: string | null;
  changedFiles: ParsedDiffFile[];
  diffSummary: DiffSummary;
  findingsCount: number;
  totalTokens: number | null;
  estimatedCostUsd: string | null;
  durationMs: number | null;
  createdAt: string;
};

export function toPublicReview(item: ReviewListItem): PublicReview {
  return {
    id: item.id,
    repoId: item.repoId,
    repoOwner: item.repoOwner,
    repoName: item.repoName,
    repoFullName: `${item.repoOwner}/${item.repoName}`,
    prNumber: item.prNumber,
    prTitle: item.prTitle,
    commitSha: item.commitSha,
    deliveryId: item.deliveryId,
    baseBranch: item.baseBranch,
    headBranch: item.headBranch,
    prUrl: item.prUrl,
    status: item.status,
    summary: item.summary ?? null,
    errorMessage: item.errorMessage ?? null,
    changedFiles: item.changedFiles,
    diffSummary: summarizeParsedDiff(item.changedFiles),
    findingsCount: item.findingsCount,
    totalTokens: item.totalTokens,
    estimatedCostUsd: item.estimatedCostUsd,
    durationMs: item.durationMs,
    createdAt: item.createdAt.toISOString(),
  };
}

export async function listUserReviews(
  store: ReviewStore,
  userId: string,
  options: ListReviewsOptions = {},
): Promise<PublicReview[]> {
  const rows = await store.listReviewsByUser(userId, options);
  return rows.map(toPublicReview);
}
