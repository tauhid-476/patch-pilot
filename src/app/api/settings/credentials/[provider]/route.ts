import {
  currentUserId,
  jsonError,
  jsonOk,
  unauthorizedResponse,
} from "@/lib/credentials/http";
import {
  isCredentialProvider,
  type CredentialProvider,
} from "@/lib/credentials/providers";
import { logCredentialEvent } from "@/lib/credentials/log";
import { getCredentialRepository } from "@/lib/credentials/repository";
import { deleteCredential } from "@/lib/credentials/service";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ provider: string }> };

async function readProvider(
  context: RouteContext,
): Promise<CredentialProvider | null> {
  const { provider } = await context.params;
  return isCredentialProvider(provider) ? provider : null;
}

export async function DELETE(_request: Request, context: RouteContext) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const provider = await readProvider(context);
  if (!provider) {
    return jsonError("Unknown credential provider.", 400);
  }

  try {
    const removed = await deleteCredential(
      getCredentialRepository(),
      userId,
      provider,
    );
    return jsonOk({ removed });
  } catch {
    logCredentialEvent("credentials.delete_failed", { provider });
    return jsonError("Could not remove this credential.", 500);
  }
}
