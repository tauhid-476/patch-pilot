import { getGitHubWebhookSecret } from "@/lib/github/config";
import {
  getWebhookDeliveryStore,
  handleGitHubWebhook,
} from "@/lib/github/webhook";
import { inngest } from "@/lib/inngest/client";
import {
  githubPullRequestEvent,
  githubRepoPushEvent,
} from "@/lib/inngest/events";
import { getRepoStore } from "@/lib/repos/repository";
import { getReviewStore } from "@/lib/reviews/repository";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const rawBody = await request.text();

  const result = await handleGitHubWebhook(
    {
      webhookSecret: getGitHubWebhookSecret(),
      repoStore: getRepoStore(),
      deliveryStore: getWebhookDeliveryStore(),
      reviewStore: getReviewStore(),
      enqueueRepoPush: async (data) => {
        await inngest.send(
          githubRepoPushEvent.create(data, {
            id: `github-push-${data.deliveryId}`,
          }),
        );
      },
      enqueuePullRequestReview: async (data) => {
        await inngest.send(
          githubPullRequestEvent.create(data, {
            id: `github-pr-${data.repoId}-${data.prNumber}-${data.commitSha}`,
          }),
        );
      },
    },
    {
      rawBody,
      headers: request.headers,
    },
  );

  return Response.json(result.body, { status: result.status });
}
