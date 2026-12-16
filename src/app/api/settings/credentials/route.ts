import {
  currentUserId,
  jsonError,
  jsonOk,
  readJsonObject,
  unauthorizedResponse,
  vaultNotConfiguredResponse,
} from "@/lib/credentials/http";
import { isCredentialProvider } from "@/lib/credentials/providers";
import { logCredentialEvent } from "@/lib/credentials/log";
import { getCredentialRepository } from "@/lib/credentials/repository";
import {
  CredentialValidationError,
  isCredentialVaultConfigured,
  listCredentials,
  saveCredential,
} from "@/lib/credentials/service";

export const dynamic = "force-dynamic";

export async function GET() {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  try {
    const credentials = await listCredentials(getCredentialRepository(), userId);
    return jsonOk({ credentials });
  } catch {
    logCredentialEvent("credentials.list_failed");
    return jsonError("Could not load credentials.", 500);
  }
}

export async function POST(request: Request) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  if (!isCredentialVaultConfigured()) {
    return vaultNotConfiguredResponse();
  }

  const body = await readJsonObject(request);
  if (!body) {
    return jsonError("Request body must be a JSON object.", 400);
  }

  const provider = body.provider;
  if (!isCredentialProvider(provider)) {
    return jsonError("Unknown credential provider.", 400);
  }

  try {
    const credential = await saveCredential(
      getCredentialRepository(),
      userId,
      provider,
      body.apiKey,
    );
    return jsonOk({ credential }, 201);
  } catch (error) {
    if (error instanceof CredentialValidationError) {
      return jsonError(error.message, 400);
    }
    logCredentialEvent("credentials.save_failed", { provider });
    return jsonError("Could not save this credential.", 500);
  }
}
