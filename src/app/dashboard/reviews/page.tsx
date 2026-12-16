import type { Metadata } from "next";
import { ReviewsList } from "@/components/reviews/reviews-list";
import { logGitHubEvent } from "@/lib/github/log";
import { getRepoStore } from "@/lib/repos/repository";
import { getReviewStore } from "@/lib/reviews/repository";
import { listUserReviews, type PublicReview } from "@/lib/reviews/service";
import { requireServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Reviews",
  description: "Pull request reviews and parsed diff hunks.",
};

export default async function ReviewsPage() {
  const session = await requireServerSession();

  let reviews: PublicReview[] = [];
  let connectedRepoCount = 0;
  let loadError: string | null = null;

  try {
    const [reviewList, repoCount] = await Promise.all([
      listUserReviews(getReviewStore(), session.user.id),
      getRepoStore().countRepositories(session.user.id),
    ]);
    reviews = reviewList;
    connectedRepoCount = repoCount;
  } catch {
    logGitHubEvent("reviews.page_load_failed");
    loadError =
      "Pull request reviews could not be loaded. Check your database connection and retry.";
  }

  return (
    <ReviewsList
      initialReviews={reviews}
      connectedRepoCount={connectedRepoCount}
      loadError={loadError}
    />
  );
}
