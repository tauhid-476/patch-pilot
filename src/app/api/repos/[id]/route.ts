import { logGitHubEvent } from "@/lib/github/log";
import {
  currentUserId,
  jsonOk,
  mapRepoErrorResponse,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getRepoStore } from "@/lib/repos/repository";
import { disconnectRepository } from "@/lib/repos/service";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, context: RouteContext) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const { id } = await context.params;

  try {
    await disconnectRepository(getRepoStore(), userId, id);
    return jsonOk({ removed: true, id });
  } catch (error) {
    logGitHubEvent("repos.disconnect_failed");
    return mapRepoErrorResponse(error, "Could not disconnect repository.");
  }
}
