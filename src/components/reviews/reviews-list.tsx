"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  ExternalLink,
  FileCode2,
  FileDiff,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  LoaderCircle,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";
import { CornerMarks, SectionLabel } from "@/components/brand/blueprint";
import { DemoRunButton } from "@/components/demo/demo-run-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ReviewStatus } from "@/db/schema";
import {
  formatDuration,
  formatUsdCost,
  formatUtcTimestamp,
} from "@/lib/reviews/detail";
import type { DiffFileStatus, DiffHunk } from "@/lib/reviews/diff-parser";
import type { PublicReview } from "@/lib/reviews/service";
import { cn } from "@/lib/utils";

export type ReviewsListProps = {
  initialReviews: PublicReview[];
  connectedRepoCount: number;
  loadError?: string | null;
};

const reviewStatusConfig: Record<
  ReviewStatus,
  { label: string; className: string; icon: LucideIcon }
> = {
  pending: {
    label: "PENDING",
    className: "border-amber/40 bg-amber/10 text-amber",
    icon: CircleDashed,
  },
  running: {
    label: "RUNNING",
    className: "border-agent/40 bg-agent/10 text-agent",
    icon: LoaderCircle,
  },
  completed: {
    label: "COMPLETED",
    className: "border-signal-400/40 bg-signal-400/10 text-signal-400",
    icon: CheckCircle2,
  },
  failed: {
    label: "FAILED",
    className: "border-coral/40 bg-coral/10 text-coral",
    icon: AlertCircle,
  },
};

const fileStatusConfig: Record<
  DiffFileStatus,
  { label: string; short: string; className: string }
> = {
  added: {
    label: "ADDED",
    short: "A",
    className: "border-signal-400/40 bg-signal-400/10 text-signal-400",
  },
  modified: {
    label: "MODIFIED",
    short: "M",
    className: "border-agent/40 bg-agent/10 text-agent",
  },
  deleted: {
    label: "DELETED",
    short: "D",
    className: "border-coral/40 bg-coral/10 text-coral",
  },
  renamed: {
    label: "RENAMED",
    short: "R",
    className: "border-amber/40 bg-amber/10 text-amber",
  },
};

function formatHunkRange(hunk: DiffHunk): string {
  if (hunk.addedLineRange) {
    const { start, end } = hunk.addedLineRange;
    return start === end ? `L${start}` : `L${start}–L${end}`;
  }
  if (hunk.removedLineRange) {
    const { start, end } = hunk.removedLineRange;
    return start === end ? `-L${start}` : `-L${start}–L${end}`;
  }
  return `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines}`;
}

function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  const config = reviewStatusConfig[status];
  const Icon = config.icon;
  return (
    <Badge
      variant="outline"
      className={cn(
        "h-6 rounded-sm px-2 font-mono text-[10px] uppercase tracking-[0.12em]",
        config.className,
      )}
    >
      <Icon
        className={cn("size-3", status === "running" && "animate-spin")}
      />
      {config.label}
    </Badge>
  );
}

function ReviewRowCard({ review }: { review: PublicReview }) {
  const [hunksOpen, setHunksOpen] = useState(false);

  return (
    <article
      data-testid={`review-item-${review.id}`}
      className="border-b border-paper/10 last:border-b-0"
    >
      <div className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-ink-850/60 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/dashboard/reviews/${review.id}`}
              className="group inline-flex min-w-0 items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal-400/60"
            >
              <Badge
                variant="outline"
                className="h-5 rounded-sm border-paper/15 bg-ink-950 px-1.5 font-mono text-[10px] text-ink-300 transition-colors group-hover:border-signal-400/40 group-hover:text-signal-400"
              >
                PR #{review.prNumber}
              </Badge>
              {review.deliveryId?.startsWith("demo-") ? (
                <Badge
                  variant="outline"
                  className="h-5 rounded-sm border-signal-400/35 bg-signal-400/10 px-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-signal-400"
                >
                  DEMO
                </Badge>
              ) : null}
              <h3 className="truncate text-sm font-medium text-paper-50 transition-colors group-hover:text-signal-400">
                {review.prTitle}
              </h3>
            </Link>
            {review.prUrl ? (
              <a
                href={review.prUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open PR #${review.prNumber} on GitHub`}
                className="text-ink-500 transition-colors hover:text-signal-400"
              >
                <ExternalLink className="size-3.5" />
              </a>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-ink-400">
            <span className="inline-flex items-center gap-1.5 text-ink-300">
              <FolderGit2 className="size-3 text-signal-400" />
              {review.repoFullName}
            </span>
            {review.headBranch || review.baseBranch ? (
              <span className="inline-flex items-center gap-1">
                <GitBranch className="size-3 text-ink-500" />
                {review.headBranch ?? "?"} → {review.baseBranch ?? "?"}
              </span>
            ) : null}
            <span>sha {review.commitSha.slice(0, 7)}</span>
            <span>{formatUtcTimestamp(review.createdAt)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 lg:shrink-0">
          <ReviewStatusBadge status={review.status} />

          <div className="flex items-center gap-2 border border-paper/10 bg-ink-950 px-2.5 py-1 font-mono text-[11px]">
            <FileDiff className="size-3 text-ink-400" />
            <span className="text-ink-200">
              {review.diffSummary.fileCount}{" "}
              {review.diffSummary.fileCount === 1 ? "file" : "files"}
            </span>
            <span className="text-signal-400">
              +{review.diffSummary.totalAdditions}
            </span>
            <span className="text-coral">
              -{review.diffSummary.totalDeletions}
            </span>
          </div>

          <span className="font-mono text-[11px] text-ink-400">
            {review.findingsCount}{" "}
            {review.findingsCount === 1 ? "finding" : "findings"}
          </span>

          {review.totalTokens !== null ? (
            <span className="font-mono text-[11px] text-ink-400">
              {review.totalTokens.toLocaleString()} tok
              {formatUsdCost(review.estimatedCostUsd)
                ? ` · ${formatUsdCost(review.estimatedCostUsd)}`
                : ""}
            </span>
          ) : null}

          <span className="font-mono text-[11px] text-ink-500">
            {formatDuration(review.durationMs)}
          </span>

          <Link
            href={`/dashboard/reviews/${review.id}`}
            className={buttonVariants({ variant: "outline", size: "xs" })}
          >
            Inspect
            <ArrowRight className="size-3" />
          </Link>
        </div>
      </div>

      {review.status === "failed" && review.errorMessage ? (
        <div className="border-t border-coral/30 bg-coral/10 px-4 py-2.5 font-mono text-[11px] text-coral">
          {review.errorMessage}
        </div>
      ) : review.summary ? (
        <div className="border-t border-paper/10 bg-ink-950/40 px-4 py-2.5 text-xs leading-relaxed text-ink-300">
          {review.summary}
        </div>
      ) : null}

      {/* Changed files list */}
      <div className="border-t border-dashed border-paper/10 bg-ink-950/60 px-4 py-3">
        {review.changedFiles.length === 0 ? (
          <p className="font-mono text-[11px] text-ink-500">
            No changed diff files recorded for this revision.
          </p>
        ) : (
          <Collapsible open={hunksOpen} onOpenChange={setHunksOpen}>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
              <p className="mono-label text-[10px] text-ink-400">
                [ Changed files ({review.changedFiles.length}) ·{" "}
                {review.diffSummary.totalHunks}{" "}
                {review.diffSummary.totalHunks === 1 ? "hunk" : "hunks"} ]
              </p>
              {review.diffSummary.totalHunks > 0 ? (
                <CollapsibleTrigger
                  render={
                    <Button type="button" variant="ghost" size="xs" />
                  }
                >
                  {hunksOpen ? (
                    <ChevronDown className="size-3" />
                  ) : (
                    <ChevronRight className="size-3" />
                  )}
                  {hunksOpen ? "Hide diff hunks" : "Inspect diff hunks"}
                </CollapsibleTrigger>
              ) : null}
            </div>

            <ul className="divide-y divide-paper/8 border border-paper/10 bg-ink-900">
              {review.changedFiles.map((file) => {
                const fileCfg = fileStatusConfig[file.status];
                return (
                  <li key={`${review.id}-${file.path}`} className="px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Badge
                          variant="outline"
                          title={fileCfg.label}
                          className={cn(
                            "h-5 w-5 justify-center rounded-sm p-0 font-mono text-[10px]",
                            fileCfg.className,
                          )}
                        >
                          {fileCfg.short}
                        </Badge>
                        <FileCode2 className="size-3.5 shrink-0 text-ink-500" />
                        <span className="truncate font-mono text-xs text-paper-50">
                          {file.path}
                        </span>
                        {file.status === "renamed" &&
                        file.oldPath !== file.newPath ? (
                          <span className="truncate font-mono text-[11px] text-ink-500">
                            (from {file.oldPath})
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                        {file.isBinary ? (
                          <span className="text-ink-500">binary</span>
                        ) : (
                          <>
                            <span className="text-signal-400">
                              +{file.additions}
                            </span>
                            <span className="text-coral">
                              -{file.deletions}
                            </span>
                            {file.hunks.map((hunk, idx) => (
                              <span
                                key={`${file.path}-range-${idx}`}
                                className="rounded-sm border border-paper/10 bg-ink-950 px-1.5 py-0.5 text-[10px] text-ink-300"
                              >
                                {formatHunkRange(hunk)}
                              </span>
                            ))}
                          </>
                        )}
                      </div>
                    </div>

                    <CollapsibleContent>
                      {file.hunks.length > 0 ? (
                        <div className="mt-2.5 space-y-2">
                          {file.hunks.map((hunk, idx) => (
                            <div
                              key={`${file.path}-hunk-${idx}`}
                              className="overflow-x-auto border border-paper/10 bg-ink-950 font-mono text-[12px] leading-5"
                            >
                              <div className="border-b border-paper/10 bg-ink-900/70 px-2.5 py-1 text-[11px] text-agent">
                                {hunk.header}
                              </div>
                              <pre className="p-2 text-ink-300">
                                {hunk.content
                                  .split("\n")
                                  .map((line, lineIdx) => {
                                    const isAdd = line.startsWith("+");
                                    const isDel = line.startsWith("-");
                                    return (
                                      <div
                                        key={`${file.path}-hunk-${idx}-line-${lineIdx}`}
                                        className={cn(
                                          "px-1.5",
                                          isAdd &&
                                            "bg-signal-400/10 text-paper-50",
                                          isDel && "bg-coral/12 text-paper-50",
                                        )}
                                      >
                                        {line || " "}
                                      </div>
                                    );
                                  })}
                              </pre>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </CollapsibleContent>
                  </li>
                );
              })}
            </ul>
          </Collapsible>
        )}
      </div>
    </article>
  );
}

export function ReviewsList({
  initialReviews,
  connectedRepoCount,
  loadError = null,
}: ReviewsListProps) {
  const [reviews, setReviews] = useState<PublicReview[]>(initialReviews);
  const [statusFilter, setStatusFilter] = useState<"all" | ReviewStatus>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  async function handleRefresh() {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const response = await fetch("/api/reviews", { cache: "no-store" });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        setRefreshError(body.error ?? "Could not refresh PR reviews.");
        return;
      }
      const data = (await response.json()) as { reviews: PublicReview[] };
      setReviews(data.reviews);
    } catch {
      setRefreshError("Could not reach the server to refresh PR reviews.");
    } finally {
      setRefreshing(false);
    }
  }

  const filteredReviews =
    statusFilter === "all"
      ? reviews
      : reviews.filter((review) => review.status === statusFilter);

  const pendingCount = reviews.filter((r) => r.status === "pending").length;
  const completedCount = reviews.filter((r) => r.status === "completed").length;
  const trackedFilesCount = reviews.reduce(
    (sum, r) => sum + r.diffSummary.fileCount,
    0,
  );

  const metrics = [
    { label: "Total reviews", value: String(reviews.length) },
    { label: "Pending", value: String(pendingCount) },
    { label: "Completed", value: String(completedCount) },
    { label: "Changed files", value: String(trackedFilesCount) },
  ];

  return (
    <div className="space-y-7">
      <div className="flex flex-col gap-4 border-b border-paper/10 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <SectionLabel className="text-signal-400">Reviews</SectionLabel>
          <h1 className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-paper-50 sm:text-3xl">
            Pull Request Reviews
          </h1>
          <p className="mt-1.5 text-sm text-ink-400">
            Incoming GitHub pull request webhooks, parsed diff hunks, and review
            records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            value={statusFilter}
            onValueChange={(value) => {
              if (value) {
                setStatusFilter(value as "all" | ReviewStatus);
              }
            }}
          >
            <SelectTrigger
              aria-label="Filter reviews by status"
              size="sm"
              className="min-w-36 rounded-md border-paper/15 bg-ink-950 text-xs text-paper-50 hover:bg-ink-900"
            >
              <SelectValue>
                {statusFilter === "all"
                  ? "All statuses"
                  : reviewStatusConfig[statusFilter].label}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className="rounded-md border border-paper/15 bg-ink-900 text-paper-50">
              <SelectItem value="all" className="text-xs">
                All statuses
              </SelectItem>
              <SelectItem value="pending" className="text-xs">
                PENDING
              </SelectItem>
              <SelectItem value="running" className="text-xs">
                RUNNING
              </SelectItem>
              <SelectItem value="completed" className="text-xs">
                COMPLETED
              </SelectItem>
              <SelectItem value="failed" className="text-xs">
                FAILED
              </SelectItem>
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
          >
            <RefreshCw
              className={cn("size-3.5", refreshing && "animate-spin")}
            />
            {refreshing ? "Refreshing..." : "Refresh"}
          </Button>

          <DemoRunButton size="sm" />
        </div>
      </div>

      {loadError ? (
        <Alert variant="destructive" className="border-coral/40 bg-coral/10">
          <AlertCircle className="size-4 text-coral" />
          <AlertTitle className="text-paper-50">Load failed</AlertTitle>
          <AlertDescription className="text-ink-300">
            {loadError}
          </AlertDescription>
        </Alert>
      ) : null}

      {refreshError ? (
        <Alert variant="destructive" className="border-coral/40 bg-coral/10">
          <AlertCircle className="size-4 text-coral" />
          <AlertTitle className="text-paper-50">Refresh failed</AlertTitle>
          <AlertDescription className="text-ink-300">
            {refreshError}
          </AlertDescription>
        </Alert>
      ) : null}

      <section
        aria-label="Review metrics"
        className="grid grid-cols-2 border border-paper/10 bg-ink-900 sm:grid-cols-4 sm:divide-x sm:divide-paper/10"
      >
        {metrics.map((metric) => (
          <div
            key={metric.label}
            className="border-b border-paper/10 p-5 sm:border-b-0"
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
              {metric.label}
            </p>
            <p className="mt-2 font-mono text-2xl font-semibold text-paper-50">
              {metric.value}
            </p>
          </div>
        ))}
      </section>

      {filteredReviews.length === 0 ? (
        <Empty className="relative rounded-none border border-dashed border-paper/15 bg-ink-900/70 py-14">
          <CornerMarks />
          <EmptyHeader>
            <EmptyMedia
              variant="icon"
              className="size-10 rounded-none border border-paper/15 bg-ink-900 text-signal-400"
            >
              <GitPullRequest className="size-5" />
            </EmptyMedia>
            <EmptyTitle className="text-base font-medium text-paper-50">
              {reviews.length === 0
                ? "No pull request reviews yet"
                : "No reviews match the selected status"}
            </EmptyTitle>
            <EmptyDescription className="text-sm text-ink-400">
              {reviews.length === 0
                ? connectedRepoCount > 0
                  ? "Open or push a commit to a pull request on a connected repository to ingest its diff and create a review."
                  : "Connect a GitHub repository first, then open or update a pull request to start automated reviews."
                : "Clear or switch the status filter above to inspect other pull request reviews."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {reviews.length === 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <DemoRunButton size="default" />
                {connectedRepoCount === 0 ? (
                  <Link
                    href="/dashboard/repos"
                    className={buttonVariants({ variant: "outline" })}
                  >
                    <FolderGit2 className="size-3.5" />
                    Connect repository
                  </Link>
                ) : null}
              </div>
            ) : statusFilter !== "all" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setStatusFilter("all")}
              >
                Show all reviews
              </Button>
            ) : null}
          </EmptyContent>
        </Empty>
      ) : (
        <section
          aria-label="Pull request reviews"
          className="overflow-hidden rounded-lg border border-paper/10 bg-ink-900"
        >
          {filteredReviews.map((review) => (
            <ReviewRowCard key={review.id} review={review} />
          ))}
        </section>
      )}
    </div>
  );
}
