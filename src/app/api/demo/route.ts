import { NextResponse } from "next/server";
import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { getCredentialRepository } from "@/lib/credentials/repository";
import { DemoRateLimitError, getDemoRunStore } from "@/lib/demo/rate-limit";
import { DemoConfigurationError, triggerDemoReview } from "@/lib/demo/service";
import { getEmbeddingsClient } from "@/lib/embeddings/client";
import { logGitHubEvent } from "@/lib/github/log";
import { getChunkStore } from "@/lib/indexing/repository";
import { inngest } from "@/lib/inngest/client";
import { reviewAiRequestedEvent } from "@/lib/inngest/events";
import {
  currentUserId,
  jsonError,
  jsonOk,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getRepoStore } from "@/lib/repos/repository";
import { getReviewStore } from "@/lib/reviews/repository";

export const dynamic = "force-dynamic";

export async function POST() {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  try {
    const result = await triggerDemoReview(
      {
        repoStore: getRepoStore(),
        chunkStore: getChunkStore(),
        reviewStore: getReviewStore(),
        demoStore: getDemoRunStore(),
        credRepo: getCredentialRepository(),
        prefRepo: getAiPreferencesRepository(),
        embeddingsClient: getEmbeddingsClient(),
        enqueueAiReview: async (data) => {
          await inngest.send(
            reviewAiRequestedEvent.create(data, {
              id: `demo-ai-review-${data.reviewId}`,
            }),
          );
        },
      },
      { userId },
    );

    return jsonOk(result, 201);
  } catch (error) {
    if (error instanceof DemoRateLimitError) {
      return NextResponse.json(
        {
          error: error.message,
          retryAfterSeconds: error.retryAfterSeconds,
          ...(error.activeReviewId
            ? { activeReviewId: error.activeReviewId }
            : {}),
        },
        {
          status: 429,
          headers: {
            "cache-control": "no-store",
            "retry-after": String(error.retryAfterSeconds),
          },
        },
      );
    }

    if (error instanceof DemoConfigurationError) {
      return jsonError(error.message, 503);
    }

    logGitHubEvent("demo.trigger_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonError(
      "Could not start the demo review pipeline. Check server logs and retry.",
      500,
    );
  }
}
