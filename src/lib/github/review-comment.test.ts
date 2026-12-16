import { describe, expect, it, vi } from "vitest";
import type { ParsedDiffFile } from "@/lib/reviews/diff-parser";
import type {
  PrReviewRecord,
  ReviewFindingRecord,
} from "@/lib/reviews/repository";
import { GitHubApiError } from "./client";
import {
  formatPullRequestReviewComment,
  formatVerificationBadge,
  postReviewCommentToGitHub,
  VERIFIED_BADGE_TEXT,
  type PostReviewCommentGitHubClient,
} from "./review-comment";

const CHANGED_FILES: ParsedDiffFile[] = [
  {
    oldPath: "src/math.ts",
    newPath: "src/math.ts",
    path: "src/math.ts",
    status: "modified",
    additions: 4,
    deletions: 1,
    isBinary: false,
    hunks: [
      {
        header: "@@ -1,4 +1,7 @@ export function add(a: number, b: number) {",
        oldStart: 1,
        oldLines: 4,
        newStart: 1,
        newLines: 10,
        addedLineRange: { start: 1, end: 10 },
        removedLineRange: { start: 1, end: 4 },
        content: "+export function add(a: number, b: number) {\n+  return a - b;\n+}",
        additions: 4,
        deletions: 1,
      },
    ],
  },
  {
    oldPath: "src/auth.ts",
    newPath: "src/auth.ts",
    path: "src/auth.ts",
    status: "modified",
    additions: 5,
    deletions: 2,
    isBinary: false,
    hunks: [
      {
        header: "@@ -10,5 +10,8 @@ export function verifyToken(token: string) {",
        oldStart: 10,
        oldLines: 5,
        newStart: 10,
        newLines: 10,
        addedLineRange: { start: 10, end: 19 },
        removedLineRange: { start: 10, end: 14 },
        content: "+  if (!token) return false;\n+  return token === expected;",
        additions: 5,
        deletions: 2,
      },
    ],
  },
];

function makeReview(overrides: Partial<PrReviewRecord> = {}): PrReviewRecord {
  return {
    id: "33333333-3333-4333-8333-000000000001",
    repoId: "22222222-2222-4222-8222-000000000001",
    prNumber: 42,
    prTitle: "Fix arithmetic and token check",
    commitSha: "abcdef1234567890",
    deliveryId: "del-42",
    baseBranch: "main",
    headBranch: "fix/bugs",
    prUrl: "https://github.com/octocat/demo/pull/42",
    changedFiles: CHANGED_FILES,
    status: "completed",
    summary: "Detected one arithmetic bug and one auth check defect.",
    errorMessage: null,
    totalTokens: 1500,
    estimatedCostUsd: "0.004500",
    durationMs: 2400,
    createdAt: new Date("2026-04-03T10:00:00.000Z"),
    ...overrides,
  };
}

function makeFinding(
  overrides: Partial<ReviewFindingRecord> = {},
): ReviewFindingRecord {
  return {
    id: "44444444-4444-4444-8444-000000000001",
    reviewId: "33333333-3333-4333-8333-000000000001",
    filePath: "src/math.ts",
    startLine: 1,
    endLine: 3,
    severity: "critical",
    category: "bug",
    title: "add subtracts instead of adding",
    explanation: "add(a, b) returns a - b instead of a + b.",
    proposedDiff: [
      "diff --git a/src/math.ts b/src/math.ts",
      "--- a/src/math.ts",
      "+++ b/src/math.ts",
      "@@ -1,3 +1,3 @@",
      " export function add(a: number, b: number) {",
      "-  return a - b;",
      "+  return a + b;",
      " }",
    ].join("\n"),
    verificationStatus: "verified_pass",
    sandboxLogs: "All tests passed.",
    attempts: 1,
    ...overrides,
  };
}

describe("formatPullRequestReviewComment", () => {
  it("renders Verified in E2B Sandbox badge and inline GitHub suggestion for passing patches", () => {
    const formatted = formatPullRequestReviewComment({
      review: makeReview(),
      findings: [makeFinding()],
    });

    expect(formatted.body).toContain("## PatchPilot Review — PR #42");
    expect(formatted.body).toContain(VERIFIED_BADGE_TEXT);
    expect(formatted.inlineCount).toBe(1);
    expect(formatted.summaryFindingCount).toBe(0);
    expect(formatted.comments).toEqual([
      {
        path: "src/math.ts",
        line: 2,
        side: "RIGHT",
        body: expect.stringContaining(VERIFIED_BADGE_TEXT),
      },
    ]);

    const inlineBody = formatted.comments[0]!.body;
    expect(inlineBody).toContain("```suggestion\n  return a + b;\n```");
    expect(inlineBody).toContain("🔴 CRITICAL");
    expect(inlineBody).toContain("(1 test run)");
  });

  it("labels failing, skipped, and pending findings clearly and avoids 1-click suggestion for failed patches", () => {
    const failedFinding = makeFinding({
      id: "finding-fail",
      filePath: "src/auth.ts",
      startLine: 11,
      endLine: 13,
      severity: "high",
      category: "security",
      title: "Timing-unsafe token comparison",
      explanation: "Use crypto.timingSafeEqual instead of ===.",
      proposedDiff: "-  return token === expected;\n+  return timingSafeEqual(a, b);",
      verificationStatus: "verification_failed",
      attempts: 4,
    });
    const skippedFinding = makeFinding({
      id: "finding-skip",
      filePath: "src/auth.ts",
      startLine: 15,
      endLine: 15,
      severity: "medium",
      category: "architecture",
      title: "Consider extracting auth helper",
      explanation: "Keep verification logic isolated.",
      proposedDiff: null,
      verificationStatus: "skipped",
      attempts: 0,
    });

    const formatted = formatPullRequestReviewComment({
      review: makeReview(),
      findings: [makeFinding(), failedFinding, skippedFinding],
    });

    expect(formatted.inlineCount).toBe(3);
    expect(formatted.body).toContain("Verified in E2B Sandbox");
    expect(formatted.body).toContain("Sandbox Verification Failed");
    expect(formatted.body).toContain("Verification Skipped");

    const failedComment = formatted.comments.find((c) => c.path === "src/auth.ts" && c.line === 13)!;
    expect(failedComment.body).toContain("Sandbox Verification Failed");
    expect(failedComment.body).toContain("(4 test runs)");
    expect(failedComment.body).toContain("```diff");
    expect(failedComment.body).not.toContain("```suggestion");

    const skippedComment = formatted.comments.find((c) => c.path === "src/auth.ts" && c.line === 15)!;
    expect(skippedComment.body).toContain("Verification Skipped");
    expect(formatVerificationBadge("pending")).toContain("Verification Pending");
  });

  it("places findings outside diff hunks into the summary body instead of invalid inline comments", () => {
    const outOfDiffFinding = makeFinding({
      id: "finding-outside",
      filePath: "src/unrelated.ts",
      startLine: 45,
      endLine: 48,
      verificationStatus: "verified_pass",
    });

    const formatted = formatPullRequestReviewComment({
      review: makeReview(),
      findings: [outOfDiffFinding],
    });

    expect(formatted.inlineCount).toBe(0);
    expect(formatted.summaryFindingCount).toBe(1);
    expect(formatted.comments).toEqual([]);
    expect(formatted.body).toContain("Findings");
    expect(formatted.body).toContain("src/unrelated.ts:L45-L48");
    expect(formatted.body).toContain(VERIFIED_BADGE_TEXT);
  });

  it("anchors pure insertions to the preceding context line and supports multi-line replacements", () => {
    const insertionFinding = makeFinding({
      id: "finding-insert",
      filePath: "src/auth.ts",
      startLine: 11,
      endLine: 12,
      proposedDiff: [
        "@@ -11,2 +11,3 @@",
        "   if (!token) return false;",
        "+  const trimmed = token.trim();",
        "   return token === expected;",
      ].join("\n"),
    });

    const multiLineFinding = makeFinding({
      id: "finding-multiline",
      filePath: "src/auth.ts",
      startLine: 14,
      endLine: 16,
      proposedDiff: [
        "@@ -14,3 +14,3 @@",
        "-  const a = token;",
        "-  return a === expected;",
        "+  const a = token.trim();",
        "+  return timingSafeEqual(a, expected);",
        " }",
      ].join("\n"),
    });

    const formatted = formatPullRequestReviewComment({
      review: makeReview(),
      findings: [insertionFinding, multiLineFinding],
    });

    expect(formatted.comments[0]).toMatchObject({
      path: "src/auth.ts",
      line: 11,
      side: "RIGHT",
    });
    expect(formatted.comments[0]!.startLine).toBeUndefined();
    expect(formatted.comments[0]!.body).toContain(
      "```suggestion\n  if (!token) return false;\n  const trimmed = token.trim();\n```",
    );

    expect(formatted.comments[1]).toMatchObject({
      path: "src/auth.ts",
      startLine: 14,
      line: 15,
      side: "RIGHT",
      startSide: "RIGHT",
    });
    expect(formatted.comments[1]!.body).toContain(
      "```suggestion\n  const a = token.trim();\n  return timingSafeEqual(a, expected);\n```",
    );
  });

  it("formats a clean summary comment when there are zero findings", () => {
    const formatted = formatPullRequestReviewComment({
      review: makeReview({ summary: "Small refactor looks clean." }),
      findings: [],
    });

    expect(formatted.comments).toEqual([]);
    expect(formatted.body).toContain("No actionable bugs");
    expect(formatted.body).toContain("Small refactor looks clean.");
  });

  it("redacts any GitHub or provider tokens from formatted comment bodies", () => {
    const leakedSecret = "ghs_super_secret_install_token_999999";
    const formatted = formatPullRequestReviewComment({
      review: makeReview({
        summary: `Checked with x-access-token:${leakedSecret}@github.com`,
      }),
      findings: [
        makeFinding({
          explanation: `Header included Bearer ${leakedSecret} and sk-proj-secretkey1234567890`,
        }),
      ],
      knownSecrets: [leakedSecret],
    });

    expect(formatted.body).not.toContain(leakedSecret);
    expect(formatted.body).not.toContain("sk-proj-secretkey1234567890");
    expect(formatted.comments[0]!.body).not.toContain(leakedSecret);
    expect(formatted.comments[0]!.body).not.toContain("sk-proj-secretkey1234567890");
    expect(formatted.comments[0]!.body).toContain("[REDACTED]");
  });
});

describe("postReviewCommentToGitHub", () => {
  it("falls back to summary-only review comment when GitHub rejects inline positions with 422", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const createPullRequestReview = vi
      .fn<PostReviewCommentGitHubClient["createPullRequestReview"]>()
      .mockRejectedValueOnce(new GitHubApiError("Validation Failed", 422))
      .mockResolvedValueOnce({
        reviewId: 777,
        htmlUrl: "https://github.com/octocat/demo/pull/42#pullrequestreview-777",
        commentsPosted: 0,
      });

    const result = await postReviewCommentToGitHub(
      { githubClient: { createPullRequestReview } },
      {
        installationId: 5001,
        owner: "octocat",
        repo: "demo",
        reviewId: "review-1",
        repoId: "repo-1",
        review: makeReview(),
        findings: [makeFinding()],
      },
    );

    expect(createPullRequestReview).toHaveBeenCalledTimes(2);
    expect(createPullRequestReview.mock.calls[0]![0].comments).toHaveLength(1);
    expect(createPullRequestReview.mock.calls[1]![0].comments).toEqual([]);
    expect(createPullRequestReview.mock.calls[1]![0].body).toContain(
      VERIFIED_BADGE_TEXT,
    );
    expect(result).toEqual({
      status: "posted",
      reviewId: "review-1",
      githubReviewId: 777,
      htmlUrl: "https://github.com/octocat/demo/pull/42#pullrequestreview-777",
      inlineCommentsPosted: 0,
      totalFindings: 1,
    });

    warnSpy.mockRestore();
    infoSpy.mockRestore();
  });

  it("logs failure without leaking tokens when GitHub posting fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const secretToken = "ghs_never_log_this_token_12345678";

    const createPullRequestReview = vi
      .fn<PostReviewCommentGitHubClient["createPullRequestReview"]>()
      .mockRejectedValueOnce(
        new GitHubApiError(`Forbidden for ${secretToken}`, 403),
      );

    const result = await postReviewCommentToGitHub(
      { githubClient: { createPullRequestReview } },
      {
        installationId: 5001,
        owner: "octocat",
        repo: "demo",
        reviewId: "review-1",
        repoId: "repo-1",
        review: makeReview(),
        findings: [makeFinding()],
        knownSecrets: [secretToken],
      },
    );

    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.httpStatus).toBe(403);
      expect(result.errorMessage).not.toContain(secretToken);
      expect(result.errorMessage).toContain("[REDACTED]");
    }

    const logged = errorSpy.mock.calls.flat().join("\n");
    expect(logged).toContain("github.review_comment_failed");
    expect(logged).not.toContain(secretToken);

    errorSpy.mockRestore();
  });
});
