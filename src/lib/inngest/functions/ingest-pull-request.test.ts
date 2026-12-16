import { NonRetriableError } from "inngest";
import { describe, expect, it, vi } from "vitest";
import { GitHubApiError, type GitHubAppClient } from "@/lib/github/client";
import type { StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import type {
  CreatePendingReviewInput,
  PrReviewRecord,
  ReviewStore,
} from "@/lib/reviews/repository";
import { executeIngestPullRequest } from "./ingest-pull-request";

function createHarness() {
  const repo: RepositoryRecord = {
    id: "22222222-2222-4222-8222-000000000001",
    userId: "user_1",
    installationId: 5001,
    githubRepoId: 4201,
    owner: "octocat",
    name: "demo-app",
    defaultBranch: "main",
    lastIndexedCommit: "commit-main-1",
    embeddingProvider: "openai",
    embeddingModel: "text-embedding-3-small",
    status: "indexed",
    chunkCount: 10,
    createdAt: new Date("2026-04-01T12:00:00.000Z"),
  };

  const reviews: PrReviewRecord[] = [];

  const repoStore: Pick<RepoStore, "findRepositoryById"> = {
    findRepositoryById: vi.fn(async (userId, repoId) => {
      if (repo.userId === userId && repo.id === repoId) {
        return repo;
      }
      return null;
    }),
  };

  const reviewStore: Pick<
    ReviewStore,
    "findByRepoPrCommit" | "createPendingReview"
  > = {
    findByRepoPrCommit: vi.fn(async (repoId, prNumber, commitSha) => {
      return (
        reviews.find(
          (r) =>
            r.repoId === repoId &&
            r.prNumber === prNumber &&
            r.commitSha === commitSha,
        ) ?? null
      );
    }),
    createPendingReview: vi.fn(async (input: CreatePendingReviewInput) => {
      const existing = reviews.find(
        (r) =>
          r.repoId === input.repoId &&
          r.prNumber === input.prNumber &&
          r.commitSha === input.commitSha,
      );
      if (existing) {
        return { review: existing, created: false };
      }
      const created: PrReviewRecord = {
        id: `33333333-3333-4333-8333-00000000000${reviews.length + 1}`,
        repoId: input.repoId,
        prNumber: input.prNumber,
        prTitle: input.prTitle,
        commitSha: input.commitSha,
        deliveryId: input.deliveryId ?? null,
        baseBranch: input.baseBranch ?? null,
        headBranch: input.headBranch ?? null,
        prUrl: input.prUrl ?? null,
        changedFiles: input.changedFiles,
        status: "pending",
        summary: null,
        errorMessage: null,
        totalTokens: null,
        estimatedCostUsd: null,
        durationMs: null,
        createdAt: new Date("2026-04-03T10:00:00.000Z"),
      };
      reviews.push(created);
      return { review: created, created: true };
    }),
  };

  const stepCalls: string[] = [];
  const step: StepRunnerLike = {
    run: vi.fn(async (id: string, fn: () => Promise<unknown> | unknown) => {
      stepCalls.push(id);
      return fn();
    }) as StepRunnerLike["run"],
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  return { repo, reviews, repoStore, reviewStore, step, stepCalls, logger };
}

const SAMPLE_DIFF = [
  "diff --git a/src/api/login.ts b/src/api/login.ts",
  "index 1111111..2222222 100644",
  "--- a/src/api/login.ts",
  "+++ b/src/api/login.ts",
  "@@ -12,4 +12,6 @@ export async function login(email: string) {",
  "   if (!email) {",
  "-    return null;",
  "+    throw new Error('Email required');",
  "   }",
  "+  return createSession(email);",
  " }",
  "diff --git a/src/api/login.test.ts b/src/api/login.test.ts",
  "new file mode 100644",
  "index 0000000..3333333",
  "--- /dev/null",
  "+++ b/src/api/login.test.ts",
  "@@ -0,0 +1,3 @@",
  "+it('throws on empty email', () => {",
  "+  expect(true).toBe(true);",
  "+});",
].join("\n");

describe("executeIngestPullRequest", () => {
  it("fetches and parses the PR diff and creates a pending pr_reviews row with changed files", async () => {
    const harness = createHarness();
    const githubClient: Pick<GitHubAppClient, "fetchPullRequestDiff"> = {
      fetchPullRequestDiff: vi.fn(async () => SAMPLE_DIFF),
    };

    const result = await executeIngestPullRequest(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        githubClient,
      },
      {
        event: {
          name: "github/pull_request.review",
          data: {
            deliveryId: "del-pr-1",
            repoId: harness.repo.id,
            userId: "user_1",
            installationId: 5001,
            owner: "octocat",
            name: "demo-app",
            prNumber: 42,
            prTitle: "Harden login validation",
            commitSha: "sha-pr-42",
            baseBranch: "main",
            headBranch: "fix/login-validation",
            prUrl: "https://github.com/octocat/demo-app/pull/42",
            action: "opened",
          },
        },
        step: harness.step,
        logger: harness.logger,
      },
    );

    expect(harness.stepCalls).toEqual([
      "load-repository",
      "check-existing-review",
      "fetch-and-parse-diff",
      "create-pending-review",
    ]);
    expect(result.status).toBe("created");
    if (result.status === "created") {
      expect(result.review.status).toBe("pending");
      expect(result.review.prNumber).toBe(42);
      expect(result.review.commitSha).toBe("sha-pr-42");
      expect(result.review.changedFiles).toHaveLength(2);
      expect(result.review.changedFiles[0]).toMatchObject({
        path: "src/api/login.ts",
        status: "modified",
        additions: 2,
        deletions: 1,
      });
      expect(result.review.changedFiles[0]!.hunks[0]).toMatchObject({
        addedLineRange: { start: 13, end: 15 },
        removedLineRange: { start: 13, end: 13 },
      });
      expect(result.review.changedFiles[1]).toMatchObject({
        path: "src/api/login.test.ts",
        status: "added",
        additions: 3,
      });
      expect(result.diffSummary).toEqual({
        fileCount: 2,
        totalHunks: 2,
        totalAdditions: 5,
        totalDeletions: 1,
      });
    }
  });

  it("skips diff fetch and review creation if the commitSha review already exists", async () => {
    const harness = createHarness();
    const githubClient: Pick<GitHubAppClient, "fetchPullRequestDiff"> = {
      fetchPullRequestDiff: vi.fn(async () => SAMPLE_DIFF),
    };

    const eventData = {
      deliveryId: "del-pr-1",
      repoId: harness.repo.id,
      userId: "user_1",
      installationId: 5001,
      owner: "octocat",
      name: "demo-app",
      prNumber: 42,
      prTitle: "Harden login validation",
      commitSha: "sha-pr-42",
      baseBranch: "main",
      headBranch: "fix/login-validation",
      prUrl: "https://github.com/octocat/demo-app/pull/42",
      action: "opened" as const,
    };

    await executeIngestPullRequest(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        githubClient,
      },
      {
        event: { name: "github/pull_request.review", data: eventData },
        step: harness.step,
      },
    );

    const second = await executeIngestPullRequest(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        githubClient,
      },
      {
        event: {
          name: "github/pull_request.review",
          data: { ...eventData, deliveryId: "del-pr-2", action: "synchronize" },
        },
        step: harness.step,
      },
    );

    expect(second).toEqual({
      status: "skipped",
      reason: "duplicate_commit",
      reviewId: "33333333-3333-4333-8333-000000000001",
    });
    expect(githubClient.fetchPullRequestDiff).toHaveBeenCalledTimes(1);
    expect(harness.reviews).toHaveLength(1);
  });

  it("wraps permanent GitHub errors in NonRetriableError while keeping transient errors retriable", async () => {
    const harness = createHarness();
    const event = {
      name: "github/pull_request.review",
      data: {
        deliveryId: "del-err",
        repoId: harness.repo.id,
        userId: "user_1",
        installationId: 5001,
        owner: "octocat",
        name: "demo-app",
        prNumber: 404,
        prTitle: "Missing PR",
        commitSha: "sha-missing",
        baseBranch: "main",
        headBranch: "fix/missing",
        prUrl: null,
        action: "opened" as const,
      },
    };

    const permanentClient: Pick<GitHubAppClient, "fetchPullRequestDiff"> = {
      fetchPullRequestDiff: vi.fn(async () => {
        throw new GitHubApiError("Not Found", 404);
      }),
    };

    await expect(
      executeIngestPullRequest(
        {
          repoStore: harness.repoStore,
          reviewStore: harness.reviewStore,
          githubClient: permanentClient,
        },
        { event, step: harness.step },
      ),
    ).rejects.toBeInstanceOf(NonRetriableError);

    const transientClient: Pick<GitHubAppClient, "fetchPullRequestDiff"> = {
      fetchPullRequestDiff: vi.fn(async () => {
        throw new GitHubApiError("GitHub unavailable", 502);
      }),
    };

    await expect(
      executeIngestPullRequest(
        {
          repoStore: harness.repoStore,
          reviewStore: harness.reviewStore,
          githubClient: transientClient,
        },
        { event, step: harness.step },
      ),
    ).rejects.toBeInstanceOf(GitHubApiError);
  });
});
