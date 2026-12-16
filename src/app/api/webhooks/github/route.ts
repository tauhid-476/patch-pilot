import { getGitHubWebhookSecret } from "@/lib/github/config";
import {
  getWebhookDeliveryStore,
  handleGitHubWebhook,
} from "@/lib/github/webhook";
import { inngest } from "@/lib/inngest/client";
import { githubRepoPushEvent } from "@/lib/inngest/events";
import { getRepoStore } from "@/lib/repos/repository";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const rawBody = await request.text();

  const result = await handleGitHubWebhook(
    {
      webhookSecret: getGitHubWebhookSecret(),
      repoStore: getRepoStore(),
      deliveryStore: getWebhookDeliveryStore(),
      enqueueRepoPush: async (data) => {
        await inngest.send(
          githubRepoPushEvent.create(data, {
            id: `github-push-${data.deliveryId}`,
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
