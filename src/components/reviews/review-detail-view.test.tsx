import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PublicReviewDetail } from "@/lib/reviews/service";
import { ReviewDetailView } from "./review-detail-view";

const BASE_DETAIL: PublicReviewDetail = {
  id: "33333333-3333-4333-8333-000000000001",
  repoId: "22222222-2222-4222-8222-000000000001",
  repoOwner: "octocat",
  repoName: "demo-app",
  repoFullName: "octocat/demo-app",
  repoStatus: "indexed",
  repoLastIndexedCommit: "abcdef1234567890",
  prNumber: 42,
  prTitle: "Harden webhook signature verification",
  commitSha: "abcdef1234567890",
  deliveryId: "del-pr-1",
  baseBranch: "main",
  headBranch: "fix/hmac-check",
  prUrl: "https://github.com/octocat/demo-app/pull/42",
  status: "completed",
  summary: "Identified 1 critical bypass and verified the patch in E2B Sandbox.",
  errorMessage: null,
  changedFiles: [
    {
      oldPath: "src/lib/github/webhook.ts",
      newPath: "src/lib/github/webhook.ts",
      path: "src/lib/github/webhook.ts",
      status: "modified",
      additions: 2,
      deletions: 1,
      isBinary: false,
      hunks: [
        {
          header: "@@ -80,3 +80,4 @@ export function verifySignature() {",
          oldStart: 80,
          oldLines: 3,
          newStart: 80,
          newLines: 4,
          addedLineRange: { start: 81, end: 82 },
          removedLineRange: { start: 81, end: 81 },
          content: " const sig = header;\n-return true;\n+return timingSafeEqual(sig, expected);",
          additions: 2,
          deletions: 1,
        },
      ],
    },
  ],
  diffSummary: {
    fileCount: 1,
    totalHunks: 1,
    totalAdditions: 2,
    totalDeletions: 1,
  },
  findingsCount: 1,
  totalTokens: 2450,
  estimatedCostUsd: "0.007200",
  durationMs: 3100,
  sandboxRuntimeMs: 1850,
  createdAt: "2026-04-03T10:15:00.000Z",
  findings: [
    {
      id: "44444444-4444-4444-8444-000000000001",
      reviewId: "33333333-3333-4333-8333-000000000001",
      filePath: "src/lib/github/webhook.ts",
      startLine: 80,
      endLine: 84,
      severity: "critical",
      category: "security",
      title: "Webhook verification returns true unconditionally",
      explanation: "Missing HMAC comparison lets forged webhook payloads pass.",
      proposedDiff: [
        "diff --git a/src/lib/github/webhook.ts b/src/lib/github/webhook.ts",
        "--- a/src/lib/github/webhook.ts",
        "+++ b/src/lib/github/webhook.ts",
        "@@ -80,3 +80,3 @@",
        " const sig = header;",
        "-return true;",
        "+return timingSafeEqual(sig, expected);",
      ].join("\n"),
      verificationStatus: "verified_pass",
      sandboxLogs:
        "=== Test Attempt 1 (PASSED, exit=0, 1850ms) ===\nPASS src/lib/github/webhook.test.ts\nToken: [REDACTED]",
      attempts: 1,
    },
  ],
};

describe("ReviewDetailView", () => {
  it("renders the ordered timeline, metrics bar, side-by-side verified patch, and redacted sandbox logs", () => {
    const html = renderToStaticMarkup(
      <ReviewDetailView initialReview={BASE_DETAIL} />,
    );

    // Header & metrics bar
    expect(html).toContain("Harden webhook signature verification");
    expect(html).toContain("3.1s");
    expect(html).toContain("2,450");
    expect(html).toContain("$0.0072");
    expect(html).toContain("1.9s");

    // 5-stage ordered timeline
    const webhookIdx = html.indexOf("timeline-step-webhook");
    const ragIdx = html.indexOf("timeline-step-rag_context");
    const llmIdx = html.indexOf("timeline-step-llm_review");
    const sandboxIdx = html.indexOf("timeline-step-e2b_sandbox");
    const verifiedIdx = html.indexOf("timeline-step-verified");
    expect(webhookIdx).toBeGreaterThan(-1);
    expect(ragIdx).toBeGreaterThan(webhookIdx);
    expect(llmIdx).toBeGreaterThan(ragIdx);
    expect(sandboxIdx).toBeGreaterThan(llmIdx);
    expect(verifiedIdx).toBeGreaterThan(sandboxIdx);

    // Side-by-side verified diff
    expect(html).toContain("Before (Original)");
    expect(html).toContain("After (Verified Patch)");
    expect(html).toContain("VERIFIED IN E2B SANDBOX");
    expect(html).toContain("return true;");
    expect(html).toContain("return timingSafeEqual(sig, expected);");

    // Raw sandbox logs (redacted)
    expect(html).toContain("E2B SANDBOX");
    expect(html).toContain("[REDACTED] SCRUBBED");
    expect(html).toContain("PASS src/lib/github/webhook.test.ts");
    expect(html).toContain("Token: [REDACTED]");
  });

  it("renders in-progress, empty-findings, and failed states sensibly", () => {
    const runningHtml = renderToStaticMarkup(
      <ReviewDetailView
        initialReview={{
          ...BASE_DETAIL,
          status: "running",
          summary: null,
          totalTokens: null,
          estimatedCostUsd: null,
          durationMs: null,
          sandboxRuntimeMs: null,
          findingsCount: 0,
          findings: [],
        }}
      />,
    );
    expect(runningHtml).toContain("AI review in progress");
    expect(runningHtml).toContain("Findings are being generated");
    expect(runningHtml).toContain("No sandbox logs captured yet");

    const emptyHtml = renderToStaticMarkup(
      <ReviewDetailView
        initialReview={{
          ...BASE_DETAIL,
          summary: "Clean pull request.",
          sandboxRuntimeMs: null,
          findingsCount: 0,
          findings: [],
        }}
      />,
    );
    expect(emptyHtml).toContain("No findings reported");
    expect(emptyHtml).toContain("Clean review — zero findings to patch");

    const failedHtml = renderToStaticMarkup(
      <ReviewDetailView
        initialReview={{
          ...BASE_DETAIL,
          status: "failed",
          summary: null,
          errorMessage: "Missing OpenAI API key for gpt-4.1.",
          sandboxRuntimeMs: null,
          findingsCount: 0,
          findings: [],
        }}
      />,
    );
    expect(failedHtml).toContain("Review pipeline failed");
    expect(failedHtml).toContain("Missing OpenAI API key for gpt-4.1.");
    expect(failedHtml).toContain("E2B sandbox did not execute");
  });
});
