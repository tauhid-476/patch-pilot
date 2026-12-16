import { getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import { logGitHubEvent } from "@/lib/github/log";
import {
  postReviewCommentToGitHub,
  type PostReviewCommentGitHubClient,
  type PostReviewCommentResult,
} from "@/lib/github/review-comment";
import { inngest } from "@/lib/inngest/client";
import {
  reviewCommentRequestedEvent,
  type ReviewCommentRequestedEventData,
} from "@/lib/inngest/events";
import type {
  LoggerLike,
  StepRunnerLike,
} from "@/lib/inngest/functions/reindex-repo";
import { getRepoStore, type RepoStore } from "@/lib/repos/repository";
import { getReviewStore, type ReviewStore } from "@/lib/reviews/repository";

export type PostReviewCommentDeps = {
  repoStore: Pick<RepoStore, "findRepositoryById">;
  reviewStore: Pick<ReviewStore, "findById" | "listFindingsByReview">;
  githubClient?: PostReviewCommentGitHubClient | null;
};

export type ExecutePostReviewCommentResult =
  | PostReviewCommentResult
  | {
      status: "skipped";
      reviewId: string;
      reason:
        | "review_not_found"
        | "repository_not_found"
        | "missing_installation"
        | "review_not_completed";
    };

export async function executePostReviewComment(
  deps: PostReviewCommentDeps,
  ctx: {
    event: { name: string; data: ReviewCommentRequestedEventData };
    step: StepRunnerLike;
    logger?: LoggerLike;
  },
  options: {
    rethrowTransient?: boolean;
  } = {},
): Promise<ExecutePostReviewCommentResult> {
  const { reviewId, userId } = ctx.event.data;

  const loaded = await ctx.step.run("load-review-for-comment", async () => {
    const review = await deps.reviewStore.findById(reviewId);
    if (!review) {
      return { kind: "skipped" as const, reason: "review_not_found" as const };
    }

    if (review.status !== "completed") {
      return {
        kind: "skipped" as const,
        reason: "review_not_completed" as const,
      };
    }

    const repo = await deps.repoStore.findRepositoryById(userId, review.repoId);
    if (!repo) {
      return {
        kind: "skipped" as const,
        reason: "repository_not_found" as const,
      };
    }

    if (!repo.installationId) {
      return {
        kind: "skipped" as const,
        reason: "missing_installation" as const,
      };
    }

    const findings = await deps.reviewStore.listFindingsByReview(review.id);
    return {
      kind: "ready" as const,
      review,
      repo: {
        id: repo.id,
        owner: repo.owner,
        name: repo.name,
        installationId: repo.installationId,
      },
      findings,
    };
  });

  if (loaded.kind === "skipped") {
    ctx.logger?.info("Skipped posting PR review comment", {
      reviewId,
      reason: loaded.reason,
    });
    return {
      status: "skipped",
      reviewId,
      reason: loaded.reason,
    };
  }

  const githubClient = deps.githubClient;
  if (!githubClient) {
    return {
      status: "skipped",
      reviewId,
      reason: "missing_installation",
    };
  }

  const outcome = await ctx.step.run("post-github-review-comment", async () =>
    postReviewCommentToGitHub(
      { githubClient },
      {
        installationId: loaded.repo.installationId,
        owner: loaded.repo.owner,
        repo: loaded.repo.name,
        reviewId: loaded.review.id,
        repoId: loaded.repo.id,
        review: loaded.review,
        findings: loaded.findings,
        rethrowTransient: options.rethrowTransient,
      },
    ),
  );

  if (outcome.status === "posted") {
    ctx.logger?.info("Posted PR review comment to GitHub", {
      reviewId: outcome.reviewId,
      githubReviewId: outcome.githubReviewId,
      inlineCommentsPosted: outcome.inlineCommentsPosted,
      totalFindings: outcome.totalFindings,
    });
  } else {
    ctx.logger?.warn("Failed to post PR review comment to GitHub", {
      reviewId: outcome.reviewId,
      httpStatus: outcome.httpStatus,
    });
  }

  return outcome;
}

export const postPullRequestReviewComment = inngest.createFunction(
  {
    id: "post-pull-request-review-comment",
    triggers: [reviewCommentRequestedEvent],
    retries: 2,
    concurrency: [{ limit: 2, key: "event.data.repoId" }],
    onFailure: async ({ event, error }) => {
      const reviewId = event.data.event.data?.reviewId ?? null;
      const repoId = event.data.event.data?.repoId ?? null;
      // Only log failure metadata — never mutate pr_reviews or review_findings state.
      logGitHubEvent("github.review_comment_exhausted", {
        reviewId,
        repoId,
        errorName: error?.name ?? "UnknownError",
      });
    },
  },
  async ({ event, step, logger }) => {
    const client = isGitHubAppConfigured() ? getGitHubAppClient() : null;
    if (client && !client.createPullRequestReview) {
      throw new Error(
        "GitHub App client does not implement createPullRequestReview.",
      );
    }

    return executePostReviewComment(
      {
        repoStore: getRepoStore(),
        reviewStore: getReviewStore(),
        githubClient: client?.createPullRequestReview
          ? {
              createPullRequestReview: client.createPullRequestReview,
            }
          : null,
      },
      {
        event,
        step: {
          run: <TResult>(id: string, fn: () => Promise<TResult> | TResult) =>
            step.run(id, fn) as Promise<TResult>,
        },
        logger,
      },
      { rethrowTransient: true },
    );
  },
);
