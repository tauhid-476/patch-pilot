import type {
  FindingSeverity,
  VerificationStatus,
} from "@/db/schema";
import type { ParsedDiffFile } from "@/lib/reviews/diff-parser";
import type {
  PrReviewRecord,
  ReviewFindingRecord,
} from "@/lib/reviews/repository";
import { logEvent } from "@/lib/logging";
import { normalizeRelativeRepoPath } from "@/lib/sandbox/patch";
import { redactSecrets } from "@/lib/sandbox/redact";
import {
  GitHubApiError,
  type CreatePullRequestReviewParams,
  type CreatePullRequestReviewResult,
  type PullRequestReviewCommentInput,
} from "./client";
import { logGitHubEvent } from "./log";

export const VERIFIED_BADGE_TEXT = "Verified in E2B Sandbox";

const SEVERITY_BADGE: Record<FindingSeverity, string> = {
  critical: "🔴 CRITICAL",
  high: "🟠 HIGH",
  medium: "🟡 MEDIUM",
  low: "🔵 LOW",
};

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

type HunkLine = {
  type: "context" | "add" | "del";
  text: string;
};

type ParsedPatchHunk = {
  oldStart: number;
  oldCount: number;
  lines: HunkLine[];
};

type SuggestionRender =
  | {
      kind: "suggestion";
      startLine: number;
      endLine: number;
      code: string;
      diffText: string;
    }
  | {
      kind: "diff";
      startLine: number;
      endLine: number;
      diffText: string;
    }
  | {
      kind: "none";
      startLine: number;
      endLine: number;
    };

export type FormatPullRequestReviewInput = {
  review: Pick<
    PrReviewRecord,
    | "prNumber"
    | "prTitle"
    | "commitSha"
    | "summary"
    | "changedFiles"
    | "totalTokens"
    | "estimatedCostUsd"
    | "durationMs"
  >;
  findings: readonly ReviewFindingRecord[];
  knownSecrets?: readonly (string | null | undefined)[];
  inlineCommentsDisabled?: boolean;
};

export type FormattedPullRequestReview = {
  body: string;
  comments: PullRequestReviewCommentInput[];
  inlineCount: number;
  summaryFindingCount: number;
};

export type PostReviewCommentGitHubClient = {
  createPullRequestReview(
    params: CreatePullRequestReviewParams,
  ): Promise<CreatePullRequestReviewResult>;
};

export type PostReviewCommentInput = {
  installationId: number;
  owner: string;
  repo: string;
  reviewId: string;
  repoId: string;
  review: FormatPullRequestReviewInput["review"];
  findings: readonly ReviewFindingRecord[];
  knownSecrets?: readonly (string | null | undefined)[];
  rethrowTransient?: boolean;
};

export type PostReviewCommentResult =
  | {
      status: "posted";
      reviewId: string;
      githubReviewId: number;
      htmlUrl: string | null;
      inlineCommentsPosted: number;
      totalFindings: number;
    }
  | {
      status: "failed";
      reviewId: string;
      errorMessage: string;
      httpStatus: number | null;
    };

function formatCodeFence(language: string, content: string): string {
  const fence = content.includes("```") ? "````" : "```";
  return `${fence}${language}\n${content}\n${fence}`;
}

/**
 * Formats the verification status badge for a finding. Passing patches always
 * include the exact "Verified in E2B Sandbox" label; failing/skipped/pending
 * states are labeled distinctly.
 */
export function formatVerificationBadge(
  status: VerificationStatus,
  attempts = 0,
): string {
  const attemptNote =
    attempts > 0
      ? ` (${attempts} test ${attempts === 1 ? "run" : "runs"})`
      : "";

  switch (status) {
    case "verified_pass":
      return `✅ **${VERIFIED_BADGE_TEXT}**${attemptNote}`;
    case "verification_failed":
      return `❌ **Sandbox Verification Failed**${attemptNote}`;
    case "skipped":
      return "⚪ **Verification Skipped**";
    case "pending":
      return "⏳ **Verification Pending**";
  }
}

function parsePatchHunks(diffText: string): {
  fileHeadersCount: number;
  hunks: ParsedPatchHunk[];
} {
  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  const hunks: ParsedPatchHunk[] = [];
  let current: ParsedPatchHunk | null = null;
  let fileHeadersCount = 0;

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      fileHeadersCount += 1;
      continue;
    }

    const headerMatch = HUNK_HEADER_RE.exec(line);
    if (headerMatch) {
      if (current) {
        hunks.push(current);
      }
      current = {
        oldStart: Number.parseInt(headerMatch[1]!, 10),
        oldCount:
          headerMatch[2] !== undefined ? Number.parseInt(headerMatch[2], 10) : 1,
        lines: [],
      };
      continue;
    }

    if (!current) {
      continue;
    }

    if (line.startsWith("\\ No newline at end of file")) {
      continue;
    }

    if (line.startsWith("+")) {
      current.lines.push({ type: "add", text: line.slice(1) });
    } else if (line.startsWith("-")) {
      current.lines.push({ type: "del", text: line.slice(1) });
    } else if (line.startsWith(" ")) {
      current.lines.push({ type: "context", text: line.slice(1) });
    } else if (line === "") {
      current.lines.push({ type: "context", text: "" });
    }
  }

  if (current) {
    hunks.push(current);
  }

  return { fileHeadersCount, hunks };
}

function extractSuggestionFromSingleHunk(
  hunk: ParsedPatchHunk,
  diffText: string,
): SuggestionRender | null {
  const firstChange = hunk.lines.findIndex((line) => line.type !== "context");
  if (firstChange === -1) {
    return null;
  }

  let lastChange = hunk.lines.length - 1;
  while (lastChange >= 0 && hunk.lines[lastChange]!.type === "context") {
    lastChange -= 1;
  }

  let trimStart = firstChange;
  let trimEnd = lastChange;
  const hasDeletions = hunk.lines
    .slice(trimStart, trimEnd + 1)
    .some((line) => line.type === "del");

  // GitHub suggestion blocks replace the commented lines, so a pure insertion
  // needs one adjacent context line anchored in the range.
  if (!hasDeletions) {
    if (trimStart > 0) {
      trimStart -= 1;
    } else if (trimEnd < hunk.lines.length - 1) {
      trimEnd += 1;
    } else {
      return null;
    }
  }

  const leadingOldCount = hunk.lines
    .slice(0, trimStart)
    .filter((line) => line.type !== "add").length;
  const replacedOldCount = hunk.lines
    .slice(trimStart, trimEnd + 1)
    .filter((line) => line.type !== "add").length;

  if (replacedOldCount < 1 || hunk.oldStart < 1) {
    return null;
  }

  const startLine = hunk.oldStart + leadingOldCount;
  const endLine = startLine + replacedOldCount - 1;
  const code = hunk.lines
    .slice(trimStart, trimEnd + 1)
    .filter((line) => line.type !== "del")
    .map((line) => line.text)
    .join("\n");

  return {
    kind: "suggestion",
    startLine,
    endLine,
    code,
    diffText,
  };
}

function resolveFindingSuggestion(
  finding: Pick<
    ReviewFindingRecord,
    "startLine" | "endLine" | "proposedDiff" | "verificationStatus"
  >,
): SuggestionRender {
  const startLine = Math.max(1, finding.startLine);
  const endLine = Math.max(startLine, finding.endLine);
  const raw = finding.proposedDiff?.replace(/\r\n/g, "\n").trim() ?? "";

  if (!raw) {
    return { kind: "none", startLine, endLine };
  }

  // Never emit a one-click commit suggestion for a patch that failed tests.
  if (finding.verificationStatus === "verification_failed") {
    return { kind: "diff", startLine, endLine, diffText: raw };
  }

  const parsed = parsePatchHunks(raw);
  if (parsed.hunks.length > 0) {
    if (parsed.fileHeadersCount <= 1 && parsed.hunks.length === 1) {
      const extracted = extractSuggestionFromSingleHunk(parsed.hunks[0]!, raw);
      if (extracted) {
        return extracted;
      }
    }
    return { kind: "diff", startLine, endLine, diffText: raw };
  }

  const rawLines = raw.split("\n");
  const looksLikeDiffHeaders = rawLines.some(
    (line) =>
      line.startsWith("diff --git ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ "),
  );
  if (looksLikeDiffHeaders) {
    return { kind: "diff", startLine, endLine, diffText: raw };
  }

  const hasDiffMarkers = rawLines.some(
    (line) => line.startsWith("+") || line.startsWith("-"),
  );
  const allDiffFormatted = rawLines.every(
    (line) =>
      line.startsWith("+") ||
      line.startsWith("-") ||
      line.startsWith(" ") ||
      line === "",
  );

  if (hasDiffMarkers && allDiffFormatted) {
    const oldLineCount = rawLines.filter(
      (line) => line.startsWith("-") || line.startsWith(" "),
    ).length;
    const findingSpan = endLine - startLine + 1;

    if (oldLineCount > 0 && oldLineCount === findingSpan) {
      const replacement = rawLines
        .filter((line) => !line.startsWith("-"))
        .map((line) =>
          line.startsWith("+") || line.startsWith(" ") ? line.slice(1) : line,
        )
        .join("\n");

      return {
        kind: "suggestion",
        startLine,
        endLine,
        code: replacement,
        diffText: raw,
      };
    }

    return { kind: "diff", startLine, endLine, diffText: raw };
  }

  return {
    kind: "suggestion",
    startLine,
    endLine,
    code: raw,
    diffText: raw,
  };
}

function isRangeInDiffHunks(
  changedFiles: readonly ParsedDiffFile[],
  filePath: string,
  startLine: number,
  endLine: number,
): boolean {
  if (changedFiles.length === 0 || startLine < 1 || endLine < startLine) {
    return false;
  }

  const normalizedTarget = normalizeRelativeRepoPath(filePath);
  const file = changedFiles.find(
    (entry) =>
      normalizeRelativeRepoPath(entry.path) === normalizedTarget ||
      normalizeRelativeRepoPath(entry.newPath) === normalizedTarget,
  );

  if (!file || file.isBinary || file.status === "deleted") {
    return false;
  }

  return file.hunks.some(
    (hunk) =>
      hunk.newLines > 0 &&
      startLine >= hunk.newStart &&
      endLine <= hunk.newStart + hunk.newLines - 1,
  );
}

function formatFindingPatchBlock(
  finding: ReviewFindingRecord,
  render: SuggestionRender,
  allowSuggestionBlock: boolean,
): string | null {
  if (render.kind === "none") {
    return null;
  }

  if (render.kind === "suggestion" && allowSuggestionBlock) {
    const heading =
      finding.verificationStatus === "verified_pass"
        ? "**Suggested Fix (Verified in E2B Sandbox):**"
        : "**Suggested Fix:**";
    return `${heading}\n${formatCodeFence("suggestion", render.code)}`;
  }

  const diffHeading =
    finding.verificationStatus === "verification_failed"
      ? "**Attempted Fix (Sandbox Verification Failed — manual review required):**"
      : "**Proposed Diff:**";
  return `${diffHeading}\n${formatCodeFence("diff", render.diffText)}`;
}

function formatFindingCommentBody(
  finding: ReviewFindingRecord,
  render: SuggestionRender,
  options: { includeLocationHeading: boolean; allowSuggestionBlock: boolean },
): string {
  const parts: string[] = [];
  const severityBadge = SEVERITY_BADGE[finding.severity];
  const verificationBadge = formatVerificationBadge(
    finding.verificationStatus,
    finding.attempts,
  );

  parts.push(
    `${severityBadge} · \`${finding.category}\` · ${verificationBadge}`,
  );

  if (options.includeLocationHeading) {
    const rangeLabel =
      finding.startLine === finding.endLine
        ? `L${finding.startLine}`
        : `L${finding.startLine}-L${finding.endLine}`;
    parts.push(
      `### ${finding.title} (\`${normalizeRelativeRepoPath(finding.filePath)}:${rangeLabel}\`)`,
    );
  } else {
    parts.push(`### ${finding.title}`);
  }

  parts.push(finding.explanation);

  if (finding.verificationStatus === "verification_failed") {
    parts.push(
      "> **Note:** Sandbox verification could not make the repository test suite pass with this fix.",
    );
  }

  const patchBlock = formatFindingPatchBlock(
    finding,
    render,
    options.allowSuggestionBlock,
  );
  if (patchBlock) {
    parts.push(patchBlock);
  }

  return parts.join("\n\n");
}

function formatDurationShort(durationMs: number | null): string | null {
  if (durationMs === null || !Number.isFinite(durationMs)) {
    return null;
  }
  if (durationMs < 1000) {
    return `${durationMs}ms`;
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}

/**
 * Formats a clean GitHub PR review body plus inline review comments (including
 * GitHub `suggestion` blocks when the line range maps cleanly to the PR diff).
 * All formatted output is scrubbed with `redactSecrets`.
 */
export function formatPullRequestReviewComment(
  input: FormatPullRequestReviewInput,
): FormattedPullRequestReview {
  const { review, findings, knownSecrets = [], inlineCommentsDisabled = false } =
    input;

  const comments: PullRequestReviewCommentInput[] = [];
  const summaryOnlyFindings: Array<{
    finding: ReviewFindingRecord;
    render: SuggestionRender;
  }> = [];

  for (const finding of findings) {
    const render = resolveFindingSuggestion(finding);
    const normalizedPath = normalizeRelativeRepoPath(finding.filePath);

    if (!inlineCommentsDisabled) {
      if (
        render.kind === "suggestion" &&
        isRangeInDiffHunks(
          review.changedFiles,
          normalizedPath,
          render.startLine,
          render.endLine,
        )
      ) {
        const body = redactSecrets(
          formatFindingCommentBody(finding, render, {
            includeLocationHeading: false,
            allowSuggestionBlock: true,
          }),
          knownSecrets,
        );
        comments.push({
          path: normalizedPath,
          line: render.endLine,
          ...(render.startLine < render.endLine
            ? { startLine: render.startLine, startSide: "RIGHT" }
            : {}),
          side: "RIGHT",
          body,
        });
        continue;
      }

      const fallbackStart = Math.max(1, finding.startLine);
      const fallbackEnd = Math.max(fallbackStart, finding.endLine);
      if (
        isRangeInDiffHunks(
          review.changedFiles,
          normalizedPath,
          fallbackStart,
          fallbackEnd,
        )
      ) {
        const allowSuggestionBlock =
          render.kind === "suggestion" &&
          render.startLine === fallbackStart &&
          render.endLine === fallbackEnd;
        const body = redactSecrets(
          formatFindingCommentBody(finding, render, {
            includeLocationHeading: false,
            allowSuggestionBlock,
          }),
          knownSecrets,
        );
        comments.push({
          path: normalizedPath,
          line: fallbackEnd,
          ...(fallbackStart < fallbackEnd
            ? { startLine: fallbackStart, startSide: "RIGHT" }
            : {}),
          side: "RIGHT",
          body,
        });
        continue;
      }
    }

    summaryOnlyFindings.push({ finding, render });
  }

  const verifiedPassCount = findings.filter(
    (f) => f.verificationStatus === "verified_pass",
  ).length;
  const verificationFailedCount = findings.filter(
    (f) => f.verificationStatus === "verification_failed",
  ).length;
  const skippedCount = findings.filter(
    (f) => f.verificationStatus === "skipped",
  ).length;
  const pendingCount = findings.filter(
    (f) => f.verificationStatus === "pending",
  ).length;

  const bodySections: string[] = [
    `## PatchPilot Review — PR #${review.prNumber}`,
  ];

  if (review.summary?.trim()) {
    bodySections.push(review.summary.trim());
  }

  if (findings.length === 0) {
    bodySections.push(
      "✅ No actionable bugs, security vulnerabilities, or performance regressions were detected in this pull request.",
    );
  } else {
    const statusChips: string[] = [`**Findings:** ${findings.length}`];
    if (verifiedPassCount > 0) {
      statusChips.push(`✅ **${VERIFIED_BADGE_TEXT}:** ${verifiedPassCount}`);
    }
    if (verificationFailedCount > 0) {
      statusChips.push(
        `❌ **Sandbox Verification Failed:** ${verificationFailedCount}`,
      );
    }
    if (skippedCount > 0) {
      statusChips.push(`⚪ **Verification Skipped:** ${skippedCount}`);
    }
    if (pendingCount > 0) {
      statusChips.push(`⏳ **Verification Pending:** ${pendingCount}`);
    }
    bodySections.push(statusChips.join(" · "));

    const tableRows = findings.map((finding) => {
      const range =
        finding.startLine === finding.endLine
          ? `L${finding.startLine}`
          : `L${finding.startLine}-L${finding.endLine}`;
      const badge = formatVerificationBadge(
        finding.verificationStatus,
        finding.attempts,
      );
      const safeTitle = finding.title.replace(/\|/g, "\\|");
      const safePath = normalizeRelativeRepoPath(finding.filePath).replace(
        /\|/g,
        "\\|",
      );
      return `| ${SEVERITY_BADGE[finding.severity]} | \`${safePath}:${range}\` | ${safeTitle} | ${badge} |`;
    });

    bodySections.push(
      [
        "| Severity | Location | Finding | Verification |",
        "| --- | --- | --- | --- |",
        ...tableRows,
      ].join("\n"),
    );
  }

  if (summaryOnlyFindings.length > 0) {
    const heading =
      comments.length > 0
        ? "### Additional Findings Outside Diff Hunks"
        : "### Findings";
    const blocks = summaryOnlyFindings.map(({ finding, render }) =>
      formatFindingCommentBody(finding, render, {
        includeLocationHeading: true,
        allowSuggestionBlock: false,
      }),
    );
    bodySections.push(heading, ...blocks);
  }

  const metaItems: string[] = [`commit \`${review.commitSha.slice(0, 7)}\``];
  const durationLabel = formatDurationShort(review.durationMs);
  if (durationLabel) {
    metaItems.push(`review time ${durationLabel}`);
  }
  if (typeof review.totalTokens === "number" && review.totalTokens > 0) {
    metaItems.push(`${review.totalTokens.toLocaleString()} tokens`);
  }
  if (review.estimatedCostUsd) {
    const cost = Number.parseFloat(review.estimatedCostUsd);
    if (Number.isFinite(cost) && cost > 0) {
      metaItems.push(
        `est. $${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}`,
      );
    }
  }
  bodySections.push(`---\n<sub>PatchPilot · ${metaItems.join(" · ")}</sub>`);

  return {
    body: redactSecrets(bodySections.join("\n\n"), knownSecrets),
    comments,
    inlineCount: comments.length,
    summaryFindingCount: summaryOnlyFindings.length,
  };
}

function isTransientPostingError(error: unknown): boolean {
  if (error instanceof GitHubApiError) {
    return error.status === 429 || error.status >= 500;
  }
  return true;
}

function logReviewCommentInfo(
  event: string,
  details: Record<string, string | number | boolean | null | undefined>,
  knownSecrets: readonly (string | null | undefined)[] = [],
): void {
  logEvent("info", event, details, knownSecrets);
}

function logReviewCommentWarn(
  event: string,
  details: Record<string, string | number | boolean | null | undefined>,
  knownSecrets: readonly (string | null | undefined)[] = [],
): void {
  logEvent("warn", event, details, knownSecrets);
}

/**
 * Posts a formatted PR review to GitHub via Octokit, falling back to a
 * summary-only review if GitHub returns HTTP 422 on inline comments.
 * Posting failures are logged safely and never mutate review state.
 */
export async function postReviewCommentToGitHub(
  deps: { githubClient: PostReviewCommentGitHubClient },
  input: PostReviewCommentInput,
): Promise<PostReviewCommentResult> {
  const formatted = formatPullRequestReviewComment({
    review: input.review,
    findings: input.findings,
    knownSecrets: input.knownSecrets,
  });

  try {
    const posted = await deps.githubClient.createPullRequestReview({
      installationId: input.installationId,
      owner: input.owner,
      repo: input.repo,
      prNumber: input.review.prNumber,
      commitId: input.review.commitSha,
      body: formatted.body,
      event: "COMMENT",
      comments: formatted.comments,
    });

    logReviewCommentInfo(
      "github.review_comment_posted",
      {
        reviewId: input.reviewId,
        repoId: input.repoId,
        prNumber: input.review.prNumber,
        githubReviewId: posted.reviewId,
        inlineCommentsPosted: posted.commentsPosted,
        totalFindings: input.findings.length,
      },
      input.knownSecrets,
    );

    return {
      status: "posted",
      reviewId: input.reviewId,
      githubReviewId: posted.reviewId,
      htmlUrl: posted.htmlUrl,
      inlineCommentsPosted: posted.commentsPosted,
      totalFindings: input.findings.length,
    };
  } catch (error) {
    if (
      error instanceof GitHubApiError &&
      error.status === 422 &&
      formatted.comments.length > 0
    ) {
      logReviewCommentWarn(
        "github.review_inline_fallback",
        {
          reviewId: input.reviewId,
          repoId: input.repoId,
          prNumber: input.review.prNumber,
          droppedInlineCount: formatted.comments.length,
        },
        input.knownSecrets,
      );

      try {
        const fallback = formatPullRequestReviewComment({
          review: input.review,
          findings: input.findings,
          knownSecrets: input.knownSecrets,
          inlineCommentsDisabled: true,
        });

        const posted = await deps.githubClient.createPullRequestReview({
          installationId: input.installationId,
          owner: input.owner,
          repo: input.repo,
          prNumber: input.review.prNumber,
          commitId: input.review.commitSha,
          body: fallback.body,
          event: "COMMENT",
          comments: [],
        });

        logReviewCommentInfo(
          "github.review_comment_posted",
          {
            reviewId: input.reviewId,
            repoId: input.repoId,
            prNumber: input.review.prNumber,
            githubReviewId: posted.reviewId,
            inlineCommentsPosted: 0,
            totalFindings: input.findings.length,
          },
          input.knownSecrets,
        );

        return {
          status: "posted",
          reviewId: input.reviewId,
          githubReviewId: posted.reviewId,
          htmlUrl: posted.htmlUrl,
          inlineCommentsPosted: 0,
          totalFindings: input.findings.length,
        };
      } catch (fallbackError) {
        return handlePostingFailure(
          input,
          fallbackError,
          input.knownSecrets ?? [],
        );
      }
    }

    return handlePostingFailure(input, error, input.knownSecrets ?? []);
  }
}

function handlePostingFailure(
  input: PostReviewCommentInput,
  error: unknown,
  knownSecrets: readonly (string | null | undefined)[],
): PostReviewCommentResult {
  const httpStatus = error instanceof GitHubApiError ? error.status : null;
  const errorName = error instanceof Error ? error.name : "UnknownError";
  const safeMessage = redactSecrets(
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "Failed to post GitHub pull request review comment.",
    knownSecrets,
  );

  logGitHubEvent("github.review_comment_failed", {
    reviewId: input.reviewId,
    repoId: input.repoId,
    prNumber: input.review.prNumber,
    status: httpStatus,
    errorName,
  });

  if (input.rethrowTransient && isTransientPostingError(error)) {
    throw error;
  }

  return {
    status: "failed",
    reviewId: input.reviewId,
    errorMessage: safeMessage,
    httpStatus,
  };
}
