import { getCredentialRepository } from "@/lib/credentials/repository";
import { getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import { logGitHubEvent } from "@/lib/github/log";
import {
  currentUserId,
  jsonOk,
  mapRepoErrorResponse,
  readJsonObject,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getRepoStore } from "@/lib/repos/repository";
import { isValidUuid } from "@/lib/repos/service";
import { createE2bSandboxClient } from "@/lib/sandbox/client";
import { runSandboxBaseline } from "@/lib/sandbox/harness";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const { id } = await context.params;
  const body = await readJsonObject(request);

  const branch = typeof body?.branch === "string" ? body.branch : undefined;
  const installCommand =
    typeof body?.installCommand === "string" ? body.installCommand : undefined;
  const testCommand =
    typeof body?.testCommand === "string" ? body.testCommand : undefined;

  try {
    const repoStore = getRepoStore();
    const targetRepo =
      isValidUuid(id) && repoStore?.findRepositoryById
        ? await repoStore.findRepositoryById(userId, id)
        : null;

    const result = await runSandboxBaseline(
      {
        credRepo: getCredentialRepository(),
        repoStore,
        githubClient: isGitHubAppConfigured()
          ? getGitHubAppClient()
          : undefined,
        sandboxClient: createE2bSandboxClient(),
      },
      {
        userId,
        repoId: id,
        branch,
        installCommand,
        testCommand,
        ...(targetRepo?.isDemo ? { allowPlatformFallback: true } : {}),
      },
    );

    return jsonOk({ result });
  } catch (error) {
    logGitHubEvent("repos.sandbox_smoke_test_failed", { repoId: id });
    return mapRepoErrorResponse(error, "Could not run sandbox smoke test.");
  }
}
