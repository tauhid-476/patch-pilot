import {
  currentUserId,
  jsonError,
  jsonOk,
  unauthorizedResponse,
  vaultNotConfiguredResponse,
} from "@/lib/credentials/http";
import { logCredentialEvent } from "@/lib/credentials/log";
import { getCredentialRepository } from "@/lib/credentials/repository";
import {
  CredentialNotFoundError,
  isCredentialVaultConfigured,
  reuseOpenAiKeyForEmbeddings,
} from "@/lib/credentials/service";

export const dynamic = "force-dynamic";

export async function POST() {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  if (!isCredentialVaultConfigured()) {
    return vaultNotConfiguredResponse();
  }

  try {
    const credential = await reuseOpenAiKeyForEmbeddings(
      getCredentialRepository(),
      userId,
    );
    return jsonOk({ credential }, 201);
  } catch (error) {
    if (error instanceof CredentialNotFoundError) {
      return jsonError(
        "Store an OpenAI key first before reusing it for embeddings.",
        404,
      );
    }
    logCredentialEvent("credentials.embeddings_reuse_failed");
    return jsonError("Could not copy OpenAI key for embeddings.", 500);
  }
}
