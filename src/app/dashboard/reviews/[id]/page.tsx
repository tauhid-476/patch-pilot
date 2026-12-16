import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { ReviewDetailView } from "@/components/reviews/review-detail-view";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { logGitHubEvent } from "@/lib/github/log";
import { getReviewStore } from "@/lib/reviews/repository";
import {
  getUserReviewDetail,
  type PublicReviewDetail,
} from "@/lib/reviews/service";
import { requireServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Review Detail",
  description:
    "Execution timeline, verified patch diff viewer, sandbox logs, and telemetry.",
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReviewDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireServerSession();
  const { id } = await params;
  const reviewId = id?.trim();

  if (!reviewId || !UUID_PATTERN.test(reviewId)) {
    notFound();
  }

  let review: PublicReviewDetail | null = null;
  let loadError: string | null = null;

  try {
    review = await getUserReviewDetail(
      getReviewStore(),
      session.user.id,
      reviewId,
    );
  } catch {
    logGitHubEvent("reviews.detail_page_load_failed", { reviewId });
    loadError =
      "Could not load pull request review details. Check your database connection and retry.";
  }

  if (loadError) {
    return (
      <div className="space-y-4">
        <Link
          href="/dashboard/reviews"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <ArrowLeft className="size-3.5" />
          Back to reviews
        </Link>
        <Alert variant="destructive" className="border-coral/40 bg-coral/10">
          <AlertCircle className="size-4 text-coral" />
          <AlertTitle className="text-paper-50">Load failed</AlertTitle>
          <AlertDescription className="text-ink-300">
            {loadError}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!review) {
    notFound();
  }

  return <ReviewDetailView initialReview={review} />;
}
