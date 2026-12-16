import { logGitHubEvent } from "@/lib/github/log";
import { getChunkStore } from "@/lib/indexing/repository";
import { getRepositoryChunks } from "@/lib/indexing/service";
import {
  currentUserId,
  jsonOk,
  mapRepoErrorResponse,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getRepoStore } from "@/lib/repos/repository";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

function parseQueryInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) ? parsed : fallback;
}

export async function GET(request: Request, context: RouteContext) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const { id } = await context.params;
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? undefined;
  const language = url.searchParams.get("language") ?? undefined;
  const filePath = url.searchParams.get("filePath") ?? undefined;
  const limit = parseQueryInt(url.searchParams.get("limit"), 50);
  const offset = parseQueryInt(url.searchParams.get("offset"), 0);

  try {
    const result = await getRepositoryChunks(
      {
        repoStore: getRepoStore(),
        chunkStore: getChunkStore(),
      },
      {
        userId,
        repoId: id,
        q,
        language,
        filePath,
        limit,
        offset,
      },
    );

    return jsonOk(result);
  } catch (error) {
    logGitHubEvent("repos.chunks_load_failed", { repoId: id });
    return mapRepoErrorResponse(error, "Could not load repository chunks.");
  }
}
