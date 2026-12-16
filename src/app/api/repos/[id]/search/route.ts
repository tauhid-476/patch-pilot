import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { getCredentialRepository } from "@/lib/credentials/repository";
import { getEmbeddingsClient } from "@/lib/embeddings/client";
import { logGitHubEvent } from "@/lib/github/log";
import { getChunkStore } from "@/lib/indexing/repository";
import {
  currentUserId,
  jsonError,
  jsonOk,
  mapRepoErrorResponse,
  readJsonObject,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getRepoStore } from "@/lib/repos/repository";
import { hybridSearchRepository } from "@/lib/search/hybrid";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

function parseOptionalInt(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return raw;
  }
  return undefined;
}

export async function POST(request: Request, context: RouteContext) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const { id } = await context.params;
  const body = await readJsonObject(request);
  if (!body) {
    return jsonError("Request body must be a JSON object.", 400);
  }

  try {
    const result = await hybridSearchRepository(
      {
        repoStore: getRepoStore(),
        chunkStore: getChunkStore(),
        credRepo: getCredentialRepository(),
        prefRepo: getAiPreferencesRepository(),
        embeddingsClient: getEmbeddingsClient(),
      },
      {
        userId,
        repoId: id,
        query: body.query,
        limit: parseOptionalInt(body.limit),
        language:
          typeof body.language === "string" ? body.language : undefined,
        filePath:
          typeof body.filePath === "string" ? body.filePath : undefined,
      },
    );

    return jsonOk(result);
  } catch (error) {
    logGitHubEvent("repos.hybrid_search_failed", { repoId: id });
    return mapRepoErrorResponse(error, "Could not search repository.");
  }
}
