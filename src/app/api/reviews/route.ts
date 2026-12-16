import type { ReviewStatus } from "@/db/schema";
import { logGitHubEvent } from "@/lib/github/log";
import {
  currentUserId,
  jsonError,
  jsonOk,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getReviewStore } from "@/lib/reviews/repository";
import { listUserReviews } from "@/lib/reviews/service";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VALID_STATUSES = new Set<ReviewStatus>([
  "pending",
  "running",
  "completed",
  "failed",
]);

export async function GET(request: Request) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const url = new URL(request.url);
  const rawRepoId = url.searchParams.get("repoId")?.trim() || undefined;
  const rawStatus = url.searchParams.get("status")?.trim() || undefined;

  if (rawRepoId && !UUID_PATTERN.test(rawRepoId)) {
    return jsonError("Invalid repository ID.", 400);
  }

  if (rawStatus && !VALID_STATUSES.has(rawStatus as ReviewStatus)) {
    return jsonError("Invalid review status filter.", 400);
  }

  try {
    const reviews = await listUserReviews(getReviewStore(), userId, {
      ...(rawRepoId ? { repoId: rawRepoId } : {}),
      ...(rawStatus ? { status: rawStatus as ReviewStatus } : {}),
    });
    return jsonOk({ reviews });
  } catch {
    logGitHubEvent("reviews.list_failed");
    return jsonError("Could not load PR reviews.", 500);
  }
}
