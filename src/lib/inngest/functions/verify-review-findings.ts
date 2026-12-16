import { NonRetriableError } from "inngest";
import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { getCredentialRepository } from "@/lib/credentials/repository";
import { getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import { inngest } from "@/lib/inngest/client";
import {
  reviewCommentRequestedEvent,
  reviewVerificationRequestedEvent,
  type ReviewVerificationRequestedEventData,
} from "@/lib/inngest/events";
import type { LoggerLike, StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import { getRepoStore } from "@/lib/repos/repository";
import { getReviewStore } from "@/lib/reviews/repository";
import { MissingE2bKeyError } from "@/lib/sandbox/harness";
import { redactSecrets, sanitizeErrorMessage } from "@/lib/sandbox/redact";
import {
  executeFixVerificationLoop,
  isPermanentVerificationError,
  isVerificationEligibleFinding,
  type FixVerificationDeps,
  type RunFixVerificationResult,
} from "@/lib/sandbox/verify-loop";

async function finalizePendingFindingsOnFailure(
  reviewStore: FixVerificationDeps["reviewStore"],
  reviewId: string,
  status: "skipped" | "verification_failed",
  reason: string,
): Promise<void> {
  const findings = await reviewStore.listFindingsByReview(reviewId);
  for (const finding of findings) {
    if (finding.verificationStatus !== "pending") {
      continue;
    }
    const nextStatus = isVerificationEligibleFinding(finding)
      ? status
      : "skipped";
    await reviewStore.updateFindingVerification({
      findingId: finding.id,
      verificationStatus: nextStatus,
      sandboxLogs: nextStatus === "skipped" ? null : redactSecrets(reason),
      attempts: 0,
    });
  }
}

export async function executeVerifyReviewFindings(
  deps: FixVerificationDeps,
  ctx: {
    event: { name: string; data: ReviewVerificationRequestedEventData };
    step: StepRunnerLike;
    logger?: LoggerLike;
  },
): Promise<RunFixVerificationResult> {
  try {
    const result = await executeFixVerificationLoop(
      deps,
      {
        reviewId: ctx.event.data.reviewId,
        userId: ctx.event.data.userId,
        allowPlatformFallback: ctx.event.data.allowPlatformFallback,
      },
      { step: ctx.step },
    );

    ctx.logger?.info("Sandbox fix verification complete", {
      reviewId: result.reviewId,
      repoId: result.repoId,
      sandboxId: result.sandboxId,
      verifiedPassCount: result.verifiedPassCount,
      verificationFailedCount: result.verificationFailedCount,
      skippedCount: result.skippedCount,
    });

    return result;
  } catch (error) {
    if (isPermanentVerificationError(error)) {
      const message =
        error instanceof Error
          ? error.message
          : "Sandbox verification failed permanently.";
      const fallbackStatus =
        error instanceof MissingE2bKeyError ? "skipped" : "verification_failed";

      await finalizePendingFindingsOnFailure(
        deps.reviewStore,
        ctx.event.data.reviewId,
        fallbackStatus,
        message,
      ).catch(() => {});

      throw new NonRetriableError(message, { cause: error });
    }
    throw error;
  }
}

export const verifyPullRequestFixes = inngest.createFunction(
  {
    id: "verify-pull-request-fixes",
    triggers: [reviewVerificationRequestedEvent],
    retries: 2,
    concurrency: [{ limit: 1, key: "event.data.repoId" }],
    onFailure: async ({ event, error }) => {
      const originalData = event.data.event.data;
      const reviewId = originalData?.reviewId;
      if (!reviewId) return;

      const message = sanitizeErrorMessage(
        error,
        "Sandbox verification failed after exhausting retries.",
      );
      await finalizePendingFindingsOnFailure(
        getReviewStore(),
        reviewId,
        "verification_failed",
        message,
      ).catch(() => {});

      if (originalData?.repoId && originalData?.userId) {
        await inngest
          .send(
            reviewCommentRequestedEvent.create(
              {
                reviewId,
                repoId: originalData.repoId,
                userId: originalData.userId,
              },
              { id: `comment-review-${reviewId}` },
            ),
          )
          .catch(() => {});
      }
    },
  },
  async ({ event, step, logger }) => {
    const result = await executeVerifyReviewFindings(
      {
        repoStore: getRepoStore(),
        reviewStore: getReviewStore(),
        credRepo: getCredentialRepository(),
        prefRepo: getAiPreferencesRepository(),
        githubClient: isGitHubAppConfigured() ? getGitHubAppClient() : undefined,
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

    await step.sendEvent(
      "enqueue-review-comment",
      reviewCommentRequestedEvent.create(
        {
          reviewId: result.reviewId,
          repoId: result.repoId,
          userId: event.data.userId,
        },
        { id: `comment-review-${result.reviewId}` },
      ),
    );

    return result;
  },
);
