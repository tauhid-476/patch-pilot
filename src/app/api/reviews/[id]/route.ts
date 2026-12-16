import { logGitHubEvent } from "@/lib/github/log";
import {
  currentUserId,
  jsonError,
  jsonOk,
  unauthorizedResponse,
} from "@/lib/repos/http";
import { getReviewStore } from "@/lib/reviews/repository";
import { getUserReviewDetail } from "@/lib/reviews/service";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const { id } = await context.params;
  const reviewId = id?.trim();
  if (!reviewId || !UUID_PATTERN.test(reviewId)) {
    return jsonError("Invalid review ID.", 400);
  }

  try {
    const review = await getUserReviewDetail(getReviewStore(), userId, reviewId);
    if (!review) {
      return jsonError("PR review not found.", 404);
    }
    return jsonOk({ review });
  } catch {
    logGitHubEvent("reviews.detail_failed", { reviewId });
    return jsonError("Could not load PR review detail.", 500);
  }
}
