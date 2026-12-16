import { NonRetriableError } from "inngest";
import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { getCredentialRepository } from "@/lib/credentials/repository";
import { getEmbeddingsClient } from "@/lib/embeddings/client";
import { getChunkStore } from "@/lib/indexing/repository";
import { inngest } from "@/lib/inngest/client";
import {
  reviewAiRequestedEvent,
  reviewCommentRequestedEvent,
  reviewVerificationRequestedEvent,
  type ReviewAiRequestedEventData,
} from "@/lib/inngest/events";
import type { LoggerLike, StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import { getRepoStore } from "@/lib/repos/repository";
import {
  executeReviewAgent,
  isPermanentReviewError,
  type ReviewAgentDeps,
  type RunReviewAgentResult,
} from "@/lib/reviews/agent";
import { getReviewStore } from "@/lib/reviews/repository";
import { sanitizeErrorMessage } from "@/lib/sandbox/redact";

export async function executeRunAiReview(
  deps: ReviewAgentDeps,
  ctx: {
    event: { name: string; data: ReviewAiRequestedEventData };
    step: StepRunnerLike;
    logger?: LoggerLike;
  },
): Promise<RunReviewAgentResult> {
  try {
    const result = await executeReviewAgent(
      deps,
      {
        reviewId: ctx.event.data.reviewId,
        userId: ctx.event.data.userId,
        allowPlatformFallback: ctx.event.data.allowPlatformFallback,
      },
      {
        step: ctx.step,
        persistTransientFailure: false,
      },
    );

    ctx.logger?.info("AI pull request review complete", {
      reviewId: result.review.id,
      repoId: result.review.repoId,
      findingsCount: result.findings.length,
      filteredCount: result.filteredCount,
      totalTokens: result.review.totalTokens,
      estimatedCostUsd: result.review.estimatedCostUsd,
    });

    return result;
  } catch (error) {
    if (isPermanentReviewError(error)) {
      const message =
        error instanceof Error
          ? error.message
          : "AI review failed permanently.";
      throw new NonRetriableError(message, { cause: error });
    }
    throw error;
  }
}

export const runAiPullRequestReview = inngest.createFunction(
  {
    id: "run-ai-pull-request-review",
    triggers: [reviewAiRequestedEvent],
    retries: 3,
    concurrency: [{ limit: 2, key: "event.data.repoId" }],
    onFailure: async ({ event, error }) => {
      const originalData = event.data.event.data;
      const reviewId = originalData?.reviewId;
      if (!reviewId) return;

      const message = sanitizeErrorMessage(
        error,
        "AI review failed after exhausting retries.",
      );
      await getReviewStore().failReview({
        reviewId,
        errorMessage: message,
      });
    },
  },
  async ({ event, step, logger }) => {
    const result = await executeRunAiReview(
      {
        repoStore: getRepoStore(),
        reviewStore: getReviewStore(),
        chunkStore: getChunkStore(),
        credRepo: getCredentialRepository(),
        prefRepo: getAiPreferencesRepository(),
        embeddingsClient: getEmbeddingsClient(),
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

    if (result.findings.length > 0) {
      await step.sendEvent(
        "enqueue-fix-verification",
        reviewVerificationRequestedEvent.create(
          {
            reviewId: result.review.id,
            repoId: result.review.repoId,
            userId: event.data.userId,
            ...(event.data.allowPlatformFallback !== undefined
              ? { allowPlatformFallback: event.data.allowPlatformFallback }
              : {}),
          },
          { id: `verify-review-${result.review.id}` },
        ),
      );
    } else {
      await step.sendEvent(
        "enqueue-review-comment",
        reviewCommentRequestedEvent.create(
          {
            reviewId: result.review.id,
            repoId: result.review.repoId,
            userId: event.data.userId,
          },
          { id: `comment-review-${result.review.id}` },
        ),
      );
    }

    return result;
  },
);
