import Link from "next/link";
import { ArrowLeft, GitPullRequest } from "lucide-react";
import { CornerMarks } from "@/components/brand/blueprint";
import { buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export default function ReviewNotFoundPage() {
  return (
    <Empty className="relative rounded-none border border-dashed border-paper/15 bg-ink-900/70 py-16">
      <CornerMarks />
      <EmptyHeader>
        <EmptyMedia
          variant="icon"
          className="size-10 rounded-none border border-paper/15 bg-ink-900 text-coral"
        >
          <GitPullRequest className="size-5" />
        </EmptyMedia>
        <EmptyTitle className="text-base font-medium text-paper-50">
          Pull request review not found
        </EmptyTitle>
        <EmptyDescription className="text-sm text-ink-400">
          This review record does not exist or belongs to another workspace.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link
          href="/dashboard/reviews"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <ArrowLeft className="size-3.5" />
          Back to reviews
        </Link>
      </EmptyContent>
    </Empty>
  );
}
