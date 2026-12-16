import type {
  FindingCategory,
  FindingSeverity,
  RepositoryStatus,
  ReviewStatus,
  VerificationStatus,
} from "@/db/schema";
import { redactSecrets } from "@/lib/sandbox/redact";
import { extractSandboxRuntimeMs } from "./detail";
import {
  summarizeParsedDiff,
  type DiffSummary,
  type ParsedDiffFile,
} from "./diff-parser";
import type {
  ListReviewsOptions,
  ReviewDetailRecord,
  ReviewFindingRecord,
  ReviewListItem,
  ReviewStore,
} from "./repository";

export type PublicReviewFinding = {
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

export type PublicReviewDetail = PublicReview & {
  repoStatus: RepositoryStatus;
  repoLastIndexedCommit: string | null;
  sandboxRuntimeMs: number | null;
  findings: PublicReviewFinding[];
};

function toPublicReviewFinding(
  finding: ReviewFindingRecord,
): PublicReviewFinding {
  return {
    id: finding.id,
    reviewId: finding.reviewId,
    filePath: finding.filePath,
    startLine: finding.startLine,
    endLine: finding.endLine,
    severity: finding.severity,
    category: finding.category,
    title: finding.title,
    explanation: finding.explanation,
    proposedDiff: finding.proposedDiff,
    verificationStatus: finding.verificationStatus,
    sandboxLogs:
      finding.sandboxLogs !== null
        ? redactSecrets(finding.sandboxLogs)
        : null,
    attempts: finding.attempts,
  };
}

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
    errorMessage: item.errorMessage ? redactSecrets(item.errorMessage) : null,
    changedFiles: item.changedFiles,
    diffSummary: summarizeParsedDiff(item.changedFiles),
    findingsCount: item.findingsCount,
    totalTokens: item.totalTokens,
    estimatedCostUsd: item.estimatedCostUsd,
    durationMs: item.durationMs,
    createdAt: item.createdAt.toISOString(),
  };
}

export function toPublicReviewDetail(
  detail: ReviewDetailRecord,
): PublicReviewDetail {
  const publicFindings = detail.findings.map(toPublicReviewFinding);
  const base = toPublicReview({
    ...detail,
    findingsCount: publicFindings.length,
  });

  return {
    ...base,
    repoStatus: detail.repoStatus,
    repoLastIndexedCommit: detail.repoLastIndexedCommit,
    sandboxRuntimeMs: extractSandboxRuntimeMs(publicFindings),
    findings: publicFindings,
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

export async function getUserReviewDetail(
  store: Pick<ReviewStore, "findUserReviewById">,
  userId: string,
  reviewId: string,
): Promise<PublicReviewDetail | null> {
  const detail = await store.findUserReviewById(userId, reviewId);
  return detail ? toPublicReviewDetail(detail) : null;
}
