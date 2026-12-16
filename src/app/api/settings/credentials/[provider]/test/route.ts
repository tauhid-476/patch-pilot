import {
  currentUserId,
  jsonError,
  jsonOk,
  unauthorizedResponse,
  vaultNotConfiguredResponse,
} from "@/lib/credentials/http";
import { isCredentialProvider } from "@/lib/credentials/providers";
import { logCredentialEvent } from "@/lib/credentials/log";
import { getCredentialRepository } from "@/lib/credentials/repository";
import {
  CredentialNotFoundError,
  isCredentialVaultConfigured,
  testSavedCredential,
} from "@/lib/credentials/service";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ provider: string }> };

export async function POST(_request: Request, context: RouteContext) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const { provider } = await context.params;
  if (!isCredentialProvider(provider)) {
    return jsonError("Unknown credential provider.", 400);
  }

  if (!isCredentialVaultConfigured()) {
    return vaultNotConfiguredResponse();
  }

  try {
    const result = await testSavedCredential(
      getCredentialRepository(),
      userId,
      provider,
    );

    return jsonOk({
      valid: result.valid,
      message: result.message,
      checkedAt: result.checkedAt.toISOString(),
      credential: result.credential,
    });
  } catch (error) {
    if (error instanceof CredentialNotFoundError) {
      return jsonError(error.message, 404);
    }
    logCredentialEvent("credentials.test_failed", { provider });
    return jsonError(
      "Could not test this credential. Check the server configuration and retry.",
      500,
    );
  }
}
