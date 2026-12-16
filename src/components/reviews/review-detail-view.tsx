"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  ExternalLink,
  FileDiff,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  LoaderCircle,
  MinusCircle,
  RefreshCw,
  ShieldCheck,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import { CornerMarks, SectionLabel } from "@/components/brand/blueprint";
import { SideBySideDiffViewer } from "@/components/reviews/side-by-side-diff-viewer";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  FindingCategory,
  FindingSeverity,
  ReviewStatus,
  VerificationStatus,
} from "@/db/schema";
import {
  buildReviewTimeline,
  formatDuration,
  formatUsdCost,
  formatUtcTimestamp,
  parsedDiffFilesToSideBySide,
  type TimelineStepStatus,
} from "@/lib/reviews/detail";
import type {
  PublicReviewDetail,
  PublicReviewFinding,
} from "@/lib/reviews/service";
import { cn } from "@/lib/utils";

export type ReviewDetailViewProps = {
  initialReview: PublicReviewDetail;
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

const severityConfig: Record<FindingSeverity, { label: string; className: string }> = {
  critical: {
    label: "CRITICAL",
    className: "border-coral/50 bg-coral/15 text-coral",
  },
  high: {
    label: "HIGH",
    className: "border-coral/40 bg-coral/10 text-coral",
  },
  medium: {
    label: "MEDIUM",
    className: "border-amber/40 bg-amber/10 text-amber",
  },
  low: {
    label: "LOW",
    className: "border-paper/20 bg-ink-950 text-ink-300",
  },
};

const categoryConfig: Record<FindingCategory, string> = {
  bug: "BUG",
  security: "SECURITY",
  performance: "PERFORMANCE",
  architecture: "ARCHITECTURE",
};

const verificationStatusConfig: Record<
  VerificationStatus,
  { label: string; className: string; icon: LucideIcon }
> = {
  verified_pass: {
    label: "VERIFIED IN E2B SANDBOX",
    className: "border-signal-400/45 bg-signal-400/12 text-signal-400",
    icon: CheckCircle2,
  },
  verification_failed: {
    label: "VERIFICATION FAILED",
    className: "border-coral/45 bg-coral/12 text-coral",
    icon: AlertCircle,
  },
  pending: {
    label: "VERIFYING",
    className: "border-sandbox/45 bg-sandbox/12 text-sandbox",
    icon: LoaderCircle,
  },
  skipped: {
    label: "SKIPPED",
    className: "border-paper/15 bg-ink-950 text-ink-400",
    icon: MinusCircle,
  },
};

const timelineStatusStyles: Record<
  TimelineStepStatus,
  {
    nodeClassName: string;
    badgeClassName: string;
    badgeLabel: string;
    icon: LucideIcon;
  }
> = {
  completed: {
    nodeClassName: "border-signal-400 bg-signal-400/15 text-signal-400",
    badgeClassName: "border-signal-400/40 bg-signal-400/10 text-signal-400",
    badgeLabel: "COMPLETED",
    icon: CheckCircle2,
  },
  active: {
    nodeClassName: "border-sandbox bg-sandbox/15 text-sandbox",
    badgeClassName: "border-sandbox/45 bg-sandbox/12 text-sandbox",
    badgeLabel: "IN PROGRESS",
    icon: LoaderCircle,
  },
  failed: {
    nodeClassName: "border-coral bg-coral/15 text-coral",
    badgeClassName: "border-coral/40 bg-coral/10 text-coral",
    badgeLabel: "FAILED",
    icon: AlertCircle,
  },
  skipped: {
    nodeClassName: "border-paper/20 bg-ink-950 text-ink-400",
    badgeClassName: "border-paper/15 bg-ink-950 text-ink-400",
    badgeLabel: "SKIPPED",
    icon: MinusCircle,
  },
  pending: {
    nodeClassName: "border-paper/15 bg-ink-950 text-ink-500",
    badgeClassName: "border-paper/15 bg-ink-950 text-ink-500",
    badgeLabel: "PENDING",
    icon: CircleDashed,
  },
};

function FindingCard({
  finding,
  index,
}: {
  finding: PublicReviewFinding;
  index: number;
}) {
  const sev = severityConfig[finding.severity];
  const verif = verificationStatusConfig[finding.verificationStatus];
  const VerifIcon = verif.icon;
  const lineRangeLabel =
    finding.startLine === finding.endLine
      ? `L${finding.startLine}`
      : `L${finding.startLine}–L${finding.endLine}`;

  return (
    <article
      data-testid={`finding-card-${finding.id}`}
      className="overflow-hidden rounded-lg border border-paper/10 bg-ink-900"
    >
      <div className="flex flex-col gap-3 border-b border-paper/10 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] text-ink-500">
            #{String(index + 1).padStart(2, "0")}
          </span>
          <Badge
            variant="outline"
            className={cn(
              "h-5 rounded-sm px-1.5 font-mono text-[10px] uppercase tracking-[0.12em]",
              sev.className,
            )}
          >
            {sev.label}
          </Badge>
          <Badge
            variant="outline"
            className="h-5 rounded-sm border-paper/15 bg-ink-950 px-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-300"
          >
            {categoryConfig[finding.category]}
          </Badge>
          <span className="font-mono text-xs text-ink-300">
            {finding.filePath}
            <span className="text-ink-500">:{lineRangeLabel}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {finding.attempts > 0 ? (
            <span className="font-mono text-[11px] text-ink-400">
              {finding.attempts} {finding.attempts === 1 ? "attempt" : "attempts"}
            </span>
          ) : null}
          <Badge
            variant="outline"
            className={cn(
              "h-6 rounded-sm px-2 font-mono text-[10px] uppercase tracking-[0.12em]",
              verif.className,
            )}
          >
            <VerifIcon
              className={cn(
                "size-3",
                finding.verificationStatus === "pending" &&
                  "animate-spin motion-reduce:animate-none",
              )}
            />
            {verif.label}
          </Badge>
        </div>
      </div>

      <div className="space-y-4 p-4">
        <div className="space-y-1.5">
          <h3 className="text-base font-medium tracking-[-0.015em] text-paper-50">
            {finding.title}
          </h3>
          <p className="max-w-3xl text-sm leading-relaxed text-ink-300">
            {finding.explanation}
          </p>
        </div>

        {finding.proposedDiff ? (
          <SideBySideDiffViewer
            diffText={finding.proposedDiff}
            filePath={finding.filePath}
            startLine={finding.startLine}
            patchLabel={
              finding.verificationStatus === "verified_pass"
                ? "VERIFIED PATCH"
                : "PROPOSED PATCH"
            }
            isVerified={finding.verificationStatus === "verified_pass"}
          />
        ) : (
          <div className="border border-dashed border-paper/15 bg-ink-950/50 px-4 py-3 font-mono text-xs text-ink-400">
            No code patch generated for this finding.
          </div>
        )}
      </div>
    </article>
  );
}

export function ReviewDetailView({ initialReview }: ReviewDetailViewProps) {
  const [review, setReview] = useState<PublicReviewDetail>(initialReview);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [prDiffOpen, setPrDiffOpen] = useState(
    initialReview.findings.length === 0,
  );

  const isVerifying =
    review.status === "completed" &&
    review.findings.some((f) => f.verificationStatus === "pending");
  const isInProgress =
    review.status === "pending" || review.status === "running" || isVerifying;

  const fetchLatest = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const response = await fetch(`/api/reviews/${review.id}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        setRefreshError(body.error ?? "Could not refresh review details.");
        return;
      }
      const data = (await response.json()) as { review: PublicReviewDetail };
      setReview(data.review);
    } catch {
      setRefreshError("Could not reach the server to refresh this review.");
    } finally {
      setRefreshing(false);
    }
  }, [review.id]);

  useEffect(() => {
    if (!isInProgress) return;
    const timer = setInterval(() => {
      void fetchLatest();
    }, 3000);
    return () => clearInterval(timer);
  }, [isInProgress, fetchLatest]);

  const statusCfg = reviewStatusConfig[review.status];
  const StatusIcon = statusCfg.icon;
  const timeline = buildReviewTimeline(review);
  const prSideBySideFiles = parsedDiffFilesToSideBySide(review.changedFiles);
  const findingsWithLogs = review.findings.filter(
    (f) => typeof f.sandboxLogs === "string" && f.sandboxLogs.trim().length > 0,
  );

  const metrics = [
    {
      label: "Latency",
      value: formatDuration(review.durationMs),
      hint: "AI review pipeline",
    },
    {
      label: "Tokens",
      value:
        review.totalTokens !== null ? review.totalTokens.toLocaleString() : "—",
      hint: "Prompt + completion",
    },
    {
      label: "Estimated cost",
      value: formatUsdCost(review.estimatedCostUsd) ?? "—",
      hint: "Provider estimate",
    },
    {
      label: "Sandbox runtime",
      value: formatDuration(review.sandboxRuntimeMs),
      hint: "E2B test execution",
    },
  ];

  const sandboxDotClass =
    findingsWithLogs.length === 0
      ? isInProgress
        ? "bg-sandbox animate-pulse motion-reduce:animate-none"
        : "bg-ink-500"
      : review.findings.some((f) => f.verificationStatus === "verified_pass")
        ? "bg-signal-400"
        : "bg-coral";

  return (
    <div className="space-y-7">
      {/* Breadcrumb & Header */}
      <div className="space-y-4 border-b border-paper/10 pb-6">
        <Breadcrumb>
          <BreadcrumbList className="font-mono text-xs text-ink-400">
            <BreadcrumbItem>
              <BreadcrumbLink
                render={<Link href="/dashboard/reviews" />}
                className="inline-flex items-center gap-1.5 hover:text-paper-50"
              >
                <ArrowLeft className="size-3" />
                Reviews
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage className="font-mono text-xs text-paper-50">
                PR #{review.prNumber}
              </BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <SectionLabel className="text-signal-400">
                Review Detail
              </SectionLabel>
              <Badge
                variant="outline"
                className={cn(
                  "h-6 rounded-sm px-2 font-mono text-[10px] uppercase tracking-[0.12em]",
                  statusCfg.className,
                )}
              >
                <StatusIcon
                  className={cn(
                    "size-3",
                    review.status === "running" &&
                      "animate-spin motion-reduce:animate-none",
                  )}
                />
                {isVerifying ? "VERIFYING" : statusCfg.label}
              </Badge>
              {review.deliveryId?.startsWith("demo-") ? (
                <Badge
                  variant="outline"
                  className="h-6 rounded-sm border-signal-400/35 bg-signal-400/10 px-2 font-mono text-[10px] uppercase tracking-[0.12em] text-signal-400"
                >
                  DEMO MODE
                </Badge>
              ) : null}
            </div>

            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-paper-50 sm:text-3xl">
              <span className="mr-2.5 font-mono text-lg text-ink-400 sm:text-xl">
                #{review.prNumber}
              </span>
              {review.prTitle}
            </h1>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-xs text-ink-400">
              <span className="inline-flex items-center gap-1.5 text-ink-200">
                <FolderGit2 className="size-3.5 text-signal-400" />
                {review.repoFullName}
              </span>
              {review.headBranch || review.baseBranch ? (
                <span className="inline-flex items-center gap-1.5">
                  <GitBranch className="size-3.5 text-ink-500" />
                  {review.headBranch ?? "?"} → {review.baseBranch ?? "?"}
                </span>
              ) : null}
              <span>sha {review.commitSha.slice(0, 7)}</span>
              <span>{formatUtcTimestamp(review.createdAt)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0">
            {review.prUrl ? (
              <a
                href={review.prUrl}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Open PR on GitHub
                <ExternalLink className="size-3.5" />
              </a>
            ) : null}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void fetchLatest()}
              disabled={refreshing}
            >
              <RefreshCw
                className={cn("size-3.5", refreshing && "animate-spin")}
              />
              {refreshing ? "Refreshing..." : "Refresh"}
            </Button>
          </div>
        </div>
      </div>

      {refreshError ? (
        <Alert variant="destructive" className="border-coral/40 bg-coral/10">
          <AlertCircle className="size-4 text-coral" />
          <AlertTitle className="text-paper-50">Refresh failed</AlertTitle>
          <AlertDescription className="text-ink-300">
            {refreshError}
          </AlertDescription>
        </Alert>
      ) : null}

      {review.status === "failed" ? (
        <Alert variant="destructive" className="border-coral/40 bg-coral/10">
          <AlertCircle className="size-4 text-coral" />
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em] text-coral">
            Review pipeline failed
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-200">
            <span>
              {review.errorMessage ??
                "The review pipeline stopped unexpectedly. Check your provider credentials or repository state and retry."}
            </span>
            <Link
              href="/dashboard/settings"
              className={buttonVariants({ variant: "outline", size: "xs" })}
            >
              Check credentials
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}

      {isInProgress ? (
        <Alert className="border-sandbox/40 bg-sandbox/10 text-paper-50">
          <LoaderCircle className="size-4 animate-spin text-sandbox motion-reduce:animate-none" />
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em] text-sandbox">
            {review.status === "pending"
              ? "Review queued"
              : review.status === "running"
                ? "AI review in progress"
                : "E2B sandbox verification running"}
          </AlertTitle>
          <AlertDescription className="text-xs text-ink-300">
            {review.status === "pending"
              ? "Webhook diff is stored. Waiting for the background worker to query RAG context and analyze changes."
              : review.status === "running"
                ? "Retrieving repository context and generating structured findings."
                : "Running proposed patches against the repository test suite inside an isolated E2B microVM."}
          </AlertDescription>
        </Alert>
      ) : null}

      {review.summary ? (
        <div className="border border-paper/10 bg-ink-900 px-4 py-3.5 text-sm leading-relaxed text-ink-200">
          <span className="mr-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
            [ Summary ]
          </span>
          {review.summary}
        </div>
      ) : null}

      {/* 4-Cell Metrics Bar */}
      <section
        aria-label="Review telemetry metrics"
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
            <p className="mt-1 font-mono text-[10px] text-ink-500">
              {metric.hint}
            </p>
          </div>
        ))}
      </section>

      {/* Step-by-Step Execution Timeline */}
      <section aria-labelledby="timeline-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel index="01" className="text-ink-300">
            Execution Timeline
          </SectionLabel>
          <span className="font-mono text-[11px] text-ink-500">
            Webhook → RAG Context → LLM Review → E2B Sandbox → Verified
          </span>
        </div>

        <div className="rounded-lg border border-paper/10 bg-ink-900 p-5">
          <h2 id="timeline-heading" className="sr-only">
            Execution Timeline
          </h2>
          <ol className="space-y-0">
            {timeline.map((step, idx) => {
              const style = timelineStatusStyles[step.status];
              const StepIcon = style.icon;
              const isLast = idx === timeline.length - 1;

              return (
                <li
                  key={step.id}
                  data-testid={`timeline-step-${step.id}`}
                  data-status={step.status}
                  className="relative flex gap-4 pb-6 last:pb-0"
                >
                  {!isLast ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute top-8 bottom-0 left-3.5 w-px -translate-x-1/2",
                        step.status === "completed"
                          ? "bg-signal-400/40"
                          : "bg-paper/12",
                      )}
                    />
                  ) : null}

                  <div
                    className={cn(
                      "relative z-10 flex size-7 shrink-0 items-center justify-center rounded-sm border",
                      style.nodeClassName,
                    )}
                  >
                    {step.status === "active" ? (
                      <span className="size-2 rounded-full bg-sandbox animate-pulse motion-reduce:animate-none" />
                    ) : (
                      <StepIcon className="size-3.5" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 pt-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-[11px] text-ink-500">
                          {step.index}
                        </span>
                        <span className="text-sm font-medium text-paper-50">
                          {step.label}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn(
                            "h-5 rounded-sm px-1.5 font-mono text-[9px] uppercase tracking-[0.12em]",
                            style.badgeClassName,
                          )}
                        >
                          {style.badgeLabel}
                        </Badge>
                      </div>

                      <span className="font-mono text-[11px] text-ink-400 tabular-nums">
                        {step.durationMs !== null
                          ? formatDuration(step.durationMs)
                          : "—"}
                      </span>
                    </div>

                    <p className="mt-1 font-mono text-xs text-ink-400">
                      {step.detail}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      {/* Findings & Side-by-Side Diff Viewer */}
      <section aria-labelledby="findings-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionLabel index="02" className="text-signal-400">
            Findings &amp; Verified Patches
          </SectionLabel>
          <span className="font-mono text-[11px] text-ink-400">
            {review.findings.length}{" "}
            {review.findings.length === 1 ? "finding" : "findings"}
          </span>
        </div>

        <h2 id="findings-heading" className="sr-only">
          Findings and Verified Patches
        </h2>

        {review.findings.length === 0 ? (
          <Empty className="relative rounded-none border border-dashed border-paper/15 bg-ink-900/70 py-12">
            <CornerMarks />
            <EmptyHeader>
              <EmptyMedia
                variant="icon"
                className="size-10 rounded-none border border-paper/15 bg-ink-900 text-signal-400"
              >
                {review.status === "failed" ? (
                  <AlertCircle className="size-5 text-coral" />
                ) : (
                  <GitPullRequest className="size-5" />
                )}
              </EmptyMedia>
              <EmptyTitle className="text-base font-medium text-paper-50">
                {review.status === "pending" || review.status === "running"
                  ? "Findings are being generated"
                  : review.status === "failed"
                    ? "No findings recorded before failure"
                    : "No findings reported"}
              </EmptyTitle>
              <EmptyDescription className="text-sm text-ink-400">
                {review.status === "pending" || review.status === "running"
                  ? "PatchPilot is still analyzing the pull request diff. Verified patches will appear here once complete."
                  : review.status === "failed"
                    ? "Fix the upstream failure above and push a new commit or re-run the review."
                    : "No high-confidence bugs, security vulnerabilities, or performance regressions were detected in this revision."}
              </EmptyDescription>
            </EmptyHeader>
            {review.prUrl ? (
              <EmptyContent>
                <a
                  href={review.prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Inspect PR #{review.prNumber} on GitHub
                  <ExternalLink className="size-3.5" />
                </a>
              </EmptyContent>
            ) : null}
          </Empty>
        ) : (
          <div className="space-y-4">
            {review.findings.map((finding, idx) => (
              <FindingCard key={finding.id} finding={finding} index={idx} />
            ))}
          </div>
        )}
      </section>

      {/* Raw Sandbox Test Logs (Redacted) */}
      <section aria-labelledby="sandbox-logs-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionLabel index="03" className="text-sandbox">
            Raw Sandbox Test Logs
          </SectionLabel>
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-400">
            <ShieldCheck className="size-3.5 text-signal-400" />
            Secrets redacted
          </span>
        </div>

        <h2 id="sandbox-logs-heading" className="sr-only">
          Raw Sandbox Test Logs
        </h2>

        <div className="overflow-hidden rounded-lg border border-paper/10 bg-ink-950">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-paper/10 bg-ink-900 px-4 py-2.5">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className={cn("size-2 rounded-full", sandboxDotClass)}
              />
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-paper-50">
                E2B SANDBOX
              </span>
              {review.sandboxRuntimeMs !== null ? (
                <span className="font-mono text-[11px] text-ink-400">
                  · {formatDuration(review.sandboxRuntimeMs)} total test time
                </span>
              ) : null}
            </div>

            <Badge
              variant="outline"
              className="h-5 rounded-sm border-paper/15 bg-ink-950 px-2 font-mono text-[9px] uppercase tracking-[0.12em] text-ink-300"
            >
              [REDACTED] SCRUBBED
            </Badge>
          </div>

          {findingsWithLogs.length === 0 ? (
            <div className="flex items-center gap-3 px-4 py-6 font-mono text-xs text-ink-400">
              <Terminal className="size-4 shrink-0 text-ink-500" />
              <span>
                {isInProgress
                  ? "No sandbox logs captured yet — waiting for E2B verification loop."
                  : review.status === "failed"
                    ? "E2B sandbox did not execute because the review failed upstream."
                    : "No sandbox logs were recorded for this review."}
              </span>
            </div>
          ) : findingsWithLogs.length === 1 ? (
            <div className="p-3">
              <CodeBlock
                size="sm"
                className="rounded-md border border-paper/10 bg-ink-950"
              >
                <CodeBlockHeader className="justify-between border-b border-paper/10 pb-2 pr-10">
                  <CodeBlockTitle className="font-mono text-xs text-ink-200">
                    {findingsWithLogs[0]!.filePath} —{" "}
                    {findingsWithLogs[0]!.title}
                  </CodeBlockTitle>
                  <CodeBlockActions>
                    <CodeBlockCopyButton
                      value={findingsWithLogs[0]!.sandboxLogs ?? ""}
                    />
                  </CodeBlockActions>
                </CodeBlockHeader>
                <CodeBlockContent className="max-h-96 text-xs leading-5 text-ink-200">
                  {findingsWithLogs[0]!.sandboxLogs}
                </CodeBlockContent>
              </CodeBlock>
            </div>
          ) : (
            <div className="p-3">
              <Tabs defaultValue={findingsWithLogs[0]!.id}>
                <TabsList className="mb-3 h-auto flex-wrap justify-start gap-1 rounded-none border border-paper/10 bg-ink-900 p-1">
                  {findingsWithLogs.map((finding, idx) => (
                    <TabsTrigger
                      key={finding.id}
                      value={finding.id}
                      className="rounded-sm px-2.5 py-1 font-mono text-[11px] data-active:bg-ink-800 data-active:text-paper-50"
                    >
                      #{idx + 1} {finding.filePath}
                    </TabsTrigger>
                  ))}
                </TabsList>

                {findingsWithLogs.map((finding) => (
                  <TabsContent key={finding.id} value={finding.id}>
                    <CodeBlock
                      size="sm"
                      className="rounded-md border border-paper/10 bg-ink-950"
                    >
                      <CodeBlockHeader className="justify-between border-b border-paper/10 pb-2 pr-10">
                        <CodeBlockTitle className="font-mono text-xs text-ink-200">
                          {finding.filePath} — {finding.title}
                        </CodeBlockTitle>
                        <CodeBlockActions>
                          <CodeBlockCopyButton
                            value={finding.sandboxLogs ?? ""}
                          />
                        </CodeBlockActions>
                      </CodeBlockHeader>
                      <CodeBlockContent className="max-h-96 text-xs leading-5 text-ink-200">
                        {finding.sandboxLogs}
                      </CodeBlockContent>
                    </CodeBlock>
                  </TabsContent>
                ))}
              </Tabs>
            </div>
          )}
        </div>
      </section>

      {/* PR Changed Files Diff Context */}
      {prSideBySideFiles.length > 0 ? (
        <section aria-labelledby="pr-diff-heading" className="space-y-3">
          <Collapsible open={prDiffOpen} onOpenChange={setPrDiffOpen}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <SectionLabel index="04" className="text-ink-300">
                  Pull Request Diff
                </SectionLabel>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-400">
                  <FileDiff className="size-3.5 text-ink-500" />
                  {review.diffSummary.fileCount}{" "}
                  {review.diffSummary.fileCount === 1 ? "file" : "files"} ·{" "}
                  <span className="text-signal-400">
                    +{review.diffSummary.totalAdditions}
                  </span>{" "}
                  <span className="text-coral">
                    -{review.diffSummary.totalDeletions}
                  </span>
                </span>
              </div>

              <CollapsibleTrigger
                render={<Button type="button" variant="outline" size="xs" />}
              >
                {prDiffOpen ? (
                  <ChevronDown className="size-3.5" />
                ) : (
                  <ChevronRight className="size-3.5" />
                )}
                {prDiffOpen ? "Hide PR diff" : "View PR diff"}
              </CollapsibleTrigger>
            </div>

            <h2 id="pr-diff-heading" className="sr-only">
              Pull Request Diff
            </h2>

            <CollapsibleContent className="mt-3 space-y-4">
              {prSideBySideFiles.map((file) => {
                const rawHunkText =
                  review.changedFiles
                    .find((f) => f.path === file.filePath)
                    ?.hunks.map((h) => `${h.header}\n${h.content}`)
                    .join("\n") ?? "";
                return (
                  <SideBySideDiffViewer
                    key={file.filePath}
                    diffText={rawHunkText}
                    filePath={file.filePath}
                    patchLabel="PR DIFF"
                  />
                );
              })}
            </CollapsibleContent>
          </Collapsible>
        </section>
      ) : null}
    </div>
  );
}
