import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PublicReview } from "@/lib/reviews/service";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { ReviewsList } from "./reviews-list";

const SAMPLE_REVIEW: PublicReview = {
  id: "33333333-3333-4333-8333-000000000001",
  repoId: "22222222-2222-4222-8222-000000000001",
  repoOwner: "octocat",
  repoName: "demo-app",
  repoFullName: "octocat/demo-app",
  prNumber: 42,
  prTitle: "Harden webhook signature verification",
  commitSha: "abcdef1234567890",
  deliveryId: "del-pr-1",
  baseBranch: "main",
  headBranch: "fix/hmac-check",
  prUrl: "https://github.com/octocat/demo-app/pull/42",
  status: "pending",
  summary: null,
  errorMessage: null,
  changedFiles: [
    {
      oldPath: "src/lib/github/webhook.ts",
      newPath: "src/lib/github/webhook.ts",
      path: "src/lib/github/webhook.ts",
      status: "modified",
      additions: 5,
      deletions: 2,
      isBinary: false,
      hunks: [
        {
          header: "@@ -80,5 +80,8 @@ export function verifySignature() {",
          oldStart: 80,
          oldLines: 5,
          newStart: 80,
          newLines: 8,
          addedLineRange: { start: 82, end: 86 },
          removedLineRange: { start: 82, end: 83 },
          content: "-old\n+new",
          additions: 5,
          deletions: 2,
        },
      ],
    },
    {
      oldPath: "src/lib/github/webhook.test.ts",
      newPath: "src/lib/github/webhook.test.ts",
      path: "src/lib/github/webhook.test.ts",
      status: "added",
      additions: 12,
      deletions: 0,
      isBinary: false,
      hunks: [
        {
          header: "@@ -0,0 +1,12 @@",
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 12,
          addedLineRange: { start: 1, end: 12 },
          removedLineRange: null,
          content: "+test",
          additions: 12,
          deletions: 0,
        },
      ],
    },
  ],
  diffSummary: {
    fileCount: 2,
    totalHunks: 2,
    totalAdditions: 17,
    totalDeletions: 2,
  },
  findingsCount: 0,
  totalTokens: null,
  estimatedCostUsd: null,
  durationMs: null,
  createdAt: "2026-04-03T10:15:00.000Z",
};

describe("ReviewsList", () => {
  it("renders the review metadata, pending status, and changed files with line ranges", () => {
    const html = renderToStaticMarkup(
      <ReviewsList initialReviews={[SAMPLE_REVIEW]} connectedRepoCount={1} />,
    );

    expect(html).toContain("Pull Request Reviews");
    expect(html).toContain(
      'href="/dashboard/reviews/33333333-3333-4333-8333-000000000001"',
    );
    expect(html).toContain("PR #42");
    expect(html).toContain("Harden webhook signature verification");
    expect(html).toContain("octocat/demo-app");
    expect(html).toContain("PENDING");
    expect(html).toContain("src/lib/github/webhook.ts");
    expect(html).toContain("src/lib/github/webhook.test.ts");
    expect(html).toContain("L82–L86");
    expect(html).toContain("L1–L12");
    expect(html).toContain("+17");
    expect(html).toContain("-2");
  });

  it("renders a clear empty state with CTA when no repositories are connected", () => {
    const html = renderToStaticMarkup(
      <ReviewsList initialReviews={[]} connectedRepoCount={0} />,
    );

    expect(html).toContain("No pull request reviews yet");
    expect(html).toContain("Connect repository");
    expect(html).not.toContain("Run 1-Click Demo");
  });

  it("renders summary, token/cost metrics, and failure error messages when populated", () => {
    const completed: PublicReview = {
      ...SAMPLE_REVIEW,
      status: "completed",
      summary: "Found 1 high-severity signature bug.",
      findingsCount: 1,
      totalTokens: 1850,
      estimatedCostUsd: "0.005400",
      durationMs: 2400,
    };
    const failed: PublicReview = {
      ...SAMPLE_REVIEW,
      id: "33333333-3333-4333-8333-000000000002",
      status: "failed",
      errorMessage: "Missing OpenAI API key for gpt-4.1.",
    };

    const html = renderToStaticMarkup(
      <ReviewsList
        initialReviews={[completed, failed]}
        connectedRepoCount={1}
      />,
    );

    expect(html).toContain("Found 1 high-severity signature bug.");
    expect(html).toContain("1,850 tok");
    expect(html).toContain("$0.0054");
    expect(html).toContain("Missing OpenAI API key for gpt-4.1.");
  });
});
