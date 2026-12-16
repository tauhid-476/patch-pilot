import { describe, expect, it, vi } from "vitest";
import { GitHubApiError } from "@/lib/github/client";
import {
  VERIFIED_BADGE_TEXT,
  type PostReviewCommentGitHubClient,
} from "@/lib/github/review-comment";
import type { StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import type { ParsedDiffFile } from "@/lib/reviews/diff-parser";
import type {
  PrReviewRecord,
  ReviewFindingRecord,
  ReviewStore,
} from "@/lib/reviews/repository";
import { executePostReviewComment } from "./post-review-comment";

const SAMPLE_DIFF_FILES: ParsedDiffFile[] = [
  {
    oldPath: "src/math.ts",
    newPath: "src/math.ts",
    path: "src/math.ts",
    status: "modified",
    additions: 2,
    deletions: 1,
    isBinary: false,
    hunks: [
      {
        header: "@@ -1,3 +1,4 @@",
        oldStart: 1,
        oldLines: 3,
        newStart: 1,
        newLines: 5,
        addedLineRange: { start: 1, end: 5 },
        removedLineRange: { start: 1, end: 3 },
        content: " export function add(a: number, b: number) {\n-  return a - b;\n+  return a + b;\n }",
        additions: 2,
        deletions: 1,
      },
    ],
  },
];

function createPostCommentHarness(options: {
  reviewStatus?: PrReviewRecord["status"];
  installationId?: number | null;
} = {}) {
  const userId = "user_post_1";
  const repoId = "22222222-2222-4222-8222-000000000001";
  const reviewId = "33333333-3333-4333-8333-000000000001";

  const repo: RepositoryRecord = {
    id: repoId,
    userId,
    installationId:
      options.installationId === undefined ? 5001 : options.installationId,
    githubRepoId: 4201,
    owner: "octocat",
    name: "patch-pilot-demo",
    defaultBranch: "main",
    lastIndexedCommit: "commit-main",
    embeddingProvider: "openai",
    embeddingModel: "text-embedding-3-small",
    status: "indexed",
    chunkCount: 4,
    createdAt: new Date("2026-04-01T12:00:00.000Z"),
  };

  const review: PrReviewRecord = {
    id: reviewId,
    repoId,
    prNumber: 17,
    prTitle: "Fix arithmetic helper",
    commitSha: "sha1234567890",
    deliveryId: "del-17",
    baseBranch: "main",
    headBranch: "fix/math",
    prUrl: "https://github.com/octocat/patch-pilot-demo/pull/17",
    changedFiles: SAMPLE_DIFF_FILES,
    status: options.reviewStatus ?? "completed",
    summary: "Found and verified arithmetic bug.",
    errorMessage: null,
    totalTokens: 1200,
    estimatedCostUsd: "0.004000",
    durationMs: 1200,
    createdAt: new Date("2026-04-03T10:00:00.000Z"),
  };

  const findings: ReviewFindingRecord[] = [
    {
      id: "44444444-4444-4444-8444-000000000001",
      reviewId,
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
      sandboxLogs: "PASS src/math.test.ts",
      attempts: 1,
    },
  ];

  const repoStore: Pick<RepoStore, "findRepositoryById"> = {
    findRepositoryById: vi.fn(async (uid, rid) =>
      uid === userId && rid === repoId ? repo : null,
    ),
  };

  const reviewStore: Pick<ReviewStore, "findById" | "listFindingsByReview"> = {
    findById: vi.fn(async (rid) => (rid === reviewId ? review : null)),
    listFindingsByReview: vi.fn(async (rid) =>
      rid === reviewId ? findings : [],
    ),
  };

  const stepCalls: string[] = [];
  const step: StepRunnerLike = {
    run: vi.fn(async (id, fn) => {
      stepCalls.push(id);
      return fn();
    }) as StepRunnerLike["run"],
  };

  return { userId, repo, review, findings, repoStore, reviewStore, step, stepCalls };
}

describe("executePostReviewComment", () => {
  it("posts formatted review comment with inline suggestion and Verified in E2B Sandbox badge", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const harness = createPostCommentHarness();
    const createPullRequestReview = vi.fn(async () => ({
      reviewId: 555,
      htmlUrl: "https://github.com/octocat/patch-pilot-demo/pull/17#pullrequestreview-555",
      commentsPosted: 1,
    }));

    const result = await executePostReviewComment(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        githubClient: { createPullRequestReview },
      },
      {
        event: {
          name: "review/comment.requested",
          data: {
            reviewId: harness.review.id,
            repoId: harness.repo.id,
            userId: harness.userId,
          },
        },
        step: harness.step,
      },
    );

    expect(harness.stepCalls).toEqual([
      "load-review-for-comment",
      "post-github-review-comment",
    ]);
    expect(result).toEqual({
      status: "posted",
      reviewId: harness.review.id,
      githubReviewId: 555,
      htmlUrl: "https://github.com/octocat/patch-pilot-demo/pull/17#pullrequestreview-555",
      inlineCommentsPosted: 1,
      totalFindings: 1,
    });
    expect(createPullRequestReview).toHaveBeenCalledWith(
      expect.objectContaining({
        installationId: 5001,
        owner: "octocat",
        repo: "patch-pilot-demo",
        prNumber: 17,
        commitId: "sha1234567890",
        event: "COMMENT",
        body: expect.stringContaining(VERIFIED_BADGE_TEXT),
        comments: [
          expect.objectContaining({
            path: "src/math.ts",
            line: 2,
            side: "RIGHT",
            body: expect.stringContaining("```suggestion\n  return a + b;\n```"),
          }),
        ],
      }),
    );

    infoSpy.mockRestore();
  });

  it("logs posting failure and does not corrupt review or finding state", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const harness = createPostCommentHarness();
    const reviewSnapshotBefore = structuredClone(harness.review);
    const findingsSnapshotBefore = structuredClone(harness.findings);

    const createPullRequestReview = vi.fn(async () => {
      throw new GitHubApiError("GitHub App lacks permission.", 403);
    });

    const result = await executePostReviewComment(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        githubClient: { createPullRequestReview },
      },
      {
        event: {
          name: "review/comment.requested",
          data: {
            reviewId: harness.review.id,
            repoId: harness.repo.id,
            userId: harness.userId,
          },
        },
        step: harness.step,
      },
    );

    expect(result).toEqual({
      status: "failed",
      reviewId: harness.review.id,
      errorMessage: "GitHub App lacks permission.",
      httpStatus: 403,
    });

    // Review and finding state remain completely intact.
    expect(harness.review).toEqual(reviewSnapshotBefore);
    expect(harness.findings).toEqual(findingsSnapshotBefore);
    expect(harness.review.status).toBe("completed");
    expect(harness.review.errorMessage).toBeNull();
    expect(harness.findings[0]!.verificationStatus).toBe("verified_pass");

    const logged = errorSpy.mock.calls.flat().join("\n");
    expect(logged).toContain("github.review_comment_failed");
    expect(logged).toContain(harness.review.id);

    errorSpy.mockRestore();
  });

  it("skips posting when review is not completed or installation is missing", async () => {
    const createPullRequestReview = vi.fn();

    const pendingHarness = createPostCommentHarness({ reviewStatus: "running" });
    const pendingRes = await executePostReviewComment(
      {
        repoStore: pendingHarness.repoStore,
        reviewStore: pendingHarness.reviewStore,
        githubClient: { createPullRequestReview },
      },
      {
        event: {
          name: "review/comment.requested",
          data: {
            reviewId: pendingHarness.review.id,
            repoId: pendingHarness.repo.id,
            userId: pendingHarness.userId,
          },
        },
        step: pendingHarness.step,
      },
    );
    expect(pendingRes).toEqual({
      status: "skipped",
      reviewId: pendingHarness.review.id,
      reason: "review_not_completed",
    });

    const noInstallHarness = createPostCommentHarness({ installationId: null });
    const noInstallRes = await executePostReviewComment(
      {
        repoStore: noInstallHarness.repoStore,
        reviewStore: noInstallHarness.reviewStore,
        githubClient: { createPullRequestReview },
      },
      {
        event: {
          name: "review/comment.requested",
          data: {
            reviewId: noInstallHarness.review.id,
            repoId: noInstallHarness.repo.id,
            userId: noInstallHarness.userId,
          },
        },
        step: noInstallHarness.step,
      },
    );
    expect(noInstallRes).toEqual({
      status: "skipped",
      reviewId: noInstallHarness.review.id,
      reason: "missing_installation",
    });
    expect(createPullRequestReview).not.toHaveBeenCalled();
  });

  it("never passes GitHub tokens to prompts, comment payloads, or logs", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const githubToken = "ghs_secret_octokit_only_token_xyz123";
    const harness = createPostCommentHarness();
    harness.review.summary = `Analyzed PR (token leak check: ${githubToken})`;
    harness.findings[0]!.explanation = `Check failed with Bearer ${githubToken}`;

    const createPullRequestReview = vi.fn<
      PostReviewCommentGitHubClient["createPullRequestReview"]
    >(async () => ({
      reviewId: 888,
      htmlUrl: "https://github.com/octocat/patch-pilot-demo/pull/17#pullrequestreview-888",
      commentsPosted: 1,
    }));

    const result = await executePostReviewComment(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        githubClient: { createPullRequestReview },
      },
      {
        event: {
          name: "review/comment.requested",
          data: {
            reviewId: harness.review.id,
            repoId: harness.repo.id,
            userId: harness.userId,
          },
        },
        step: harness.step,
      },
    );

    expect(result.status).toBe("posted");
    const callPayload = createPullRequestReview.mock.calls[0]![0];
    expect(JSON.stringify(callPayload)).not.toContain(githubToken);

    const allLogs = [
      ...logSpy.mock.calls,
      ...infoSpy.mock.calls,
      ...warnSpy.mock.calls,
      ...errorSpy.mock.calls,
    ]
      .flat()
      .join("\n");
    expect(allLogs).not.toContain(githubToken);

    logSpy.mockRestore();
    infoSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });
});
