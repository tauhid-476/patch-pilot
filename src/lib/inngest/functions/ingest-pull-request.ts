import { NonRetriableError } from "inngest";
import { GitHubApiError, getGitHubAppClient, type GitHubAppClient } from "@/lib/github/client";
import { inngest } from "@/lib/inngest/client";
import {
  githubPullRequestEvent,
  reviewAiRequestedEvent,
  type GitHubPullRequestEventData,
} from "@/lib/inngest/events";
import type { LoggerLike, StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import { getRepoStore, type RepoStore } from "@/lib/repos/repository";
import {
  parseUnifiedDiff,
  summarizeParsedDiff,
  type DiffSummary,
  type ParsedDiffFile,
} from "@/lib/reviews/diff-parser";
import {
  getReviewStore,
  type PrReviewRecord,
  type ReviewStore,
} from "@/lib/reviews/repository";

export type IngestPullRequestDeps = {
  repoStore: Pick<RepoStore, "findRepositoryById">;
  reviewStore: Pick<ReviewStore, "findByRepoPrCommit" | "createPendingReview">;
  githubClient: Pick<GitHubAppClient, "fetchPullRequestDiff">;
};

export type IngestPullRequestResult =
  | {
      status: "skipped";
      reason: "repository_not_found" | "missing_installation" | "duplicate_commit";
      reviewId?: string;
    }
  | {
      status: "created";
      review: PrReviewRecord;
      diffSummary: DiffSummary;
    };

function isPermanentGitHubError(error: unknown): boolean {
  return (
    error instanceof GitHubApiError &&
    (error.status === 401 || error.status === 403 || error.status === 404)
  );
}

export async function executeIngestPullRequest(
  deps: IngestPullRequestDeps,
  ctx: {
    event: { name: string; data: GitHubPullRequestEventData };
    step: StepRunnerLike;
    logger?: LoggerLike;
  },
): Promise<IngestPullRequestResult> {
  const { data } = ctx.event;

  const repoMeta = await ctx.step.run("load-repository", async () => {
    const repo = await deps.repoStore.findRepositoryById(
      data.userId,
      data.repoId,
    );
    if (!repo) {
      return null;
    }

    return {
      id: repo.id,
      userId: repo.userId,
      installationId: repo.installationId ?? data.installationId,
      owner: repo.owner,
      name: repo.name,
    };
  });

  if (!repoMeta) {
    return { status: "skipped", reason: "repository_not_found" };
  }

  if (!repoMeta.installationId) {
    return { status: "skipped", reason: "missing_installation" };
  }

  const existing = await ctx.step.run("check-existing-review", async () => {
    return deps.reviewStore.findByRepoPrCommit(
      repoMeta.id,
      data.prNumber,
      data.commitSha,
    );
  });

  if (existing) {
    return {
      status: "skipped",
      reason: "duplicate_commit",
      reviewId: existing.id,
    };
  }

  const parsedDiff = await ctx.step.run("fetch-and-parse-diff", async () => {
    try {
      const rawDiff = await deps.githubClient.fetchPullRequestDiff({
        installationId: repoMeta.installationId,
        owner: repoMeta.owner,
        repo: repoMeta.name,
        prNumber: data.prNumber,
      });

      const changedFiles: ParsedDiffFile[] = parseUnifiedDiff(rawDiff);
      return {
        changedFiles,
        diffSummary: summarizeParsedDiff(changedFiles),
      };
    } catch (error) {
      if (isPermanentGitHubError(error)) {
        const message =
          error instanceof Error
            ? error.message
            : "Pull request diff fetch failed permanently.";
        throw new NonRetriableError(message, { cause: error });
      }
      throw error;
    }
  });

  const outcome = await ctx.step.run("create-pending-review", async () => {
    const { review, created } = await deps.reviewStore.createPendingReview({
      repoId: repoMeta.id,
      prNumber: data.prNumber,
      prTitle: data.prTitle,
      commitSha: data.commitSha,
      deliveryId: data.deliveryId,
      baseBranch: data.baseBranch,
      headBranch: data.headBranch,
      prUrl: data.prUrl,
      changedFiles: parsedDiff.changedFiles,
    });

    return { review, created };
  });

  if (!outcome.created) {
    return {
      status: "skipped",
      reason: "duplicate_commit",
      reviewId: outcome.review.id,
    };
  }

  ctx.logger?.info("Created pending PR review from webhook diff", {
    reviewId: outcome.review.id,
    repoId: repoMeta.id,
    prNumber: data.prNumber,
    commitSha: data.commitSha,
    deliveryId: data.deliveryId,
    fileCount: parsedDiff.diffSummary.fileCount,
    totalHunks: parsedDiff.diffSummary.totalHunks,
  });

  return {
    status: "created",
    review: outcome.review,
    diffSummary: parsedDiff.diffSummary,
  };
}

export const ingestPullRequestReview = inngest.createFunction(
  {
    id: "ingest-pull-request-review",
    triggers: [githubPullRequestEvent],
    retries: 4,
    concurrency: [{ limit: 1, key: "event.data.repoId" }],
  },
  async ({ event, step, logger }) => {
    const result = await executeIngestPullRequest(
      {
        repoStore: getRepoStore(),
        reviewStore: getReviewStore(),
        githubClient: getGitHubAppClient(),
      },
      {
        event,
        step: {
          run: <TResult>(id: string, fn: () => Promise<TResult> | TResult) =>
            step.run(id, fn) as Promise<TResult>,
        },
        logger,
      },
    );

    if (result.status === "created") {
      await step.sendEvent(
        "enqueue-ai-review",
        reviewAiRequestedEvent.create(
          {
            reviewId: result.review.id,
            repoId: result.review.repoId,
            userId: event.data.userId,
          },
          { id: `ai-review-${result.review.id}` },
        ),
      );
    }

    return result;
  },
);
