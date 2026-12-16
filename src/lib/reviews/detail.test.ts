import { describe, expect, it } from "vitest";
import {
  buildReviewTimeline,
  extractSandboxRuntimeMs,
  parseSideBySideDiff,
  parsedDiffFilesToSideBySide,
} from "./detail";
import type { ParsedDiffFile } from "./diff-parser";
import type { ReviewDetailRecord } from "./repository";
import { toPublicReviewDetail } from "./service";

const SAMPLE_CHANGED_FILES: ParsedDiffFile[] = [
  {
    oldPath: "src/auth/session.ts",
    newPath: "src/auth/session.ts",
    path: "src/auth/session.ts",
    status: "modified",
    additions: 2,
    deletions: 1,
    isBinary: false,
    hunks: [
      {
        header: "@@ -14,4 +14,5 @@ export function verify(token: string) {",
        oldStart: 14,
        oldLines: 4,
        newStart: 14,
        newLines: 5,
        addedLineRange: { start: 15, end: 16 },
        removedLineRange: { start: 15, end: 15 },
        content: " if (!token) {\n-  return true;\n+  return false;\n+}",
        additions: 2,
        deletions: 1,
      },
    ],
  },
];

describe("extractSandboxRuntimeMs", () => {
  it("sums recorded test attempt durations from sandbox logs", () => {
    const runtimeMs = extractSandboxRuntimeMs([
      {
        sandboxLogs: [
          "=== Test Attempt 1 (FAILED, exit=1, 640ms) ===",
          "AssertionError",
          "=== Test Attempt 2 (PASSED, exit=0, 1180ms) ===",
          "All tests passed",
        ].join("\n"),
      },
      {
        sandboxLogs: "=== Test Attempt 1 (PASSED, exit=0, 420ms) ===",
      },
      { sandboxLogs: null },
    ]);

    expect(runtimeMs).toBe(2240);
  });

  it("returns null when no timed test attempt headers exist", () => {
    expect(
      extractSandboxRuntimeMs([
        { sandboxLogs: "Missing E2B API key." },
        { sandboxLogs: null },
      ]),
    ).toBeNull();
  });
});

describe("buildReviewTimeline", () => {
  const baseInput = {
    deliveryId: "del-123",
    errorMessage: null,
    changedFiles: SAMPLE_CHANGED_FILES,
    diffSummary: {
      fileCount: 1,
      totalHunks: 1,
      totalAdditions: 2,
      totalDeletions: 1,
    },
    durationMs: 2400,
    repoStatus: "indexed" as const,
    repoLastIndexedCommit: "abc1234",
  };

  it("renders ordered 5-step completed timeline when findings pass E2B verification", () => {
    const steps = buildReviewTimeline({
      ...baseInput,
      status: "completed",
      findings: [{ verificationStatus: "verified_pass", attempts: 2 }],
      sandboxRuntimeMs: 1820,
    });

    expect(steps.map((s) => s.label)).toEqual([
      "Webhook",
      "RAG Context",
      "LLM Review",
      "E2B Sandbox",
      "Verified",
    ]);
    expect(steps.map((s) => s.status)).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
      "completed",
    ]);
    expect(steps[2]?.durationMs).toBe(2400);
    expect(steps[3]?.durationMs).toBe(1820);
    expect(steps[4]?.detail).toContain("verified in E2B Sandbox");
  });

  it("marks E2B Sandbox active when review completed but findings are still pending verification", () => {
    const steps = buildReviewTimeline({
      ...baseInput,
      status: "completed",
      findings: [{ verificationStatus: "pending", attempts: 0 }],
      sandboxRuntimeMs: null,
    });

    expect(steps.map((s) => s.status)).toEqual([
      "completed",
      "completed",
      "completed",
      "active",
      "pending",
    ]);
  });

  it("marks downstream steps pending when review is running or pending", () => {
    const pendingSteps = buildReviewTimeline({
      ...baseInput,
      status: "pending",
      durationMs: null,
      findings: [],
      sandboxRuntimeMs: null,
    });
    expect(pendingSteps.map((s) => s.status)).toEqual([
      "completed",
      "pending",
      "pending",
      "pending",
      "pending",
    ]);

    const runningSteps = buildReviewTimeline({
      ...baseInput,
      status: "running",
      durationMs: null,
      findings: [],
      sandboxRuntimeMs: null,
    });
    expect(runningSteps.map((s) => s.status)).toEqual([
      "completed",
      "active",
      "pending",
      "pending",
      "pending",
    ]);
  });

  it("handles clean completed review with zero findings", () => {
    const steps = buildReviewTimeline({
      ...baseInput,
      status: "completed",
      findings: [],
      sandboxRuntimeMs: null,
    });

    expect(steps.map((s) => s.status)).toEqual([
      "completed",
      "completed",
      "completed",
      "skipped",
      "completed",
    ]);
  });

  it("handles failed review and failed sandbox verification", () => {
    const failedReviewSteps = buildReviewTimeline({
      ...baseInput,
      status: "failed",
      errorMessage: "OpenAI API key rejected (HTTP 401).",
      findings: [],
      sandboxRuntimeMs: null,
    });
    expect(failedReviewSteps.map((s) => s.status)).toEqual([
      "completed",
      "completed",
      "failed",
      "skipped",
      "failed",
    ]);

    const failedSandboxSteps = buildReviewTimeline({
      ...baseInput,
      status: "completed",
      findings: [{ verificationStatus: "verification_failed", attempts: 3 }],
      sandboxRuntimeMs: 3100,
    });
    expect(failedSandboxSteps.map((s) => s.status)).toEqual([
      "completed",
      "completed",
      "completed",
      "failed",
      "failed",
    ]);
  });
});

describe("parseSideBySideDiff", () => {
  it("aligns context, deletions, and additions across columns with line numbers", () => {
    const diff = [
      "diff --git a/src/auth/session.ts b/src/auth/session.ts",
      "--- a/src/auth/session.ts",
      "+++ b/src/auth/session.ts",
      "@@ -14,4 +14,5 @@ export function verify(token: string) {",
      "   if (!token) {",
      "-    return true;",
      "+    return false;",
      "+    // reject empty tokens",
      "   }",
    ].join("\n");

    const parsed = parseSideBySideDiff(diff);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.filePath).toBe("src/auth/session.ts");
    const rows = parsed[0]?.hunks[0]?.rows ?? [];
    expect(rows).toEqual([
      {
        kind: "context",
        left: { lineNumber: 14, text: "  if (!token) {", type: "context" },
        right: { lineNumber: 14, text: "  if (!token) {", type: "context" },
      },
      {
        kind: "change",
        left: { lineNumber: 15, text: "    return true;", type: "removed" },
        right: { lineNumber: 15, text: "    return false;", type: "added" },
      },
      {
        kind: "change",
        left: null,
        right: {
          lineNumber: 16,
          text: "    // reject empty tokens",
          type: "added",
        },
      },
      {
        kind: "context",
        left: { lineNumber: 16, text: "  }", type: "context" },
        right: { lineNumber: 17, text: "  }", type: "context" },
      },
    ]);
  });

  it("handles headerless raw diff snippets using fallback path and start line", () => {
    const parsed = parseSideBySideDiff(
      "-const ok = true;\n+const ok = false;",
      "src/flag.ts",
      42,
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.filePath).toBe("src/flag.ts");
    expect(parsed[0]?.hunks[0]?.rows[0]).toEqual({
      kind: "change",
      left: { lineNumber: 42, text: "const ok = true;", type: "removed" },
      right: { lineNumber: 42, text: "const ok = false;", type: "added" },
    });
  });

  it("converts PR changedFiles into side-by-side structures", () => {
    const converted = parsedDiffFilesToSideBySide(SAMPLE_CHANGED_FILES);
    expect(converted).toHaveLength(1);
    expect(converted[0]?.filePath).toBe("src/auth/session.ts");
    // 1 context row + 1 paired del/add replacement row + 1 added row = 3 rows
    expect(converted[0]?.hunks[0]?.rows).toHaveLength(3);
  });
});

describe("toPublicReviewDetail redaction", () => {
  it("redacts secrets in sandboxLogs and errorMessage before returning to UI", () => {
    const record: ReviewDetailRecord = {
      id: "33333333-3333-4333-8333-000000000001",
      repoId: "22222222-2222-4222-8222-000000000001",
      repoOwner: "octocat",
      repoName: "demo-app",
      repoStatus: "indexed",
      repoLastIndexedCommit: "abcdef1",
      prNumber: 42,
      prTitle: "Fix token leak",
      commitSha: "abcdef1234567890",
      deliveryId: "del-1",
      baseBranch: "main",
      headBranch: "fix/auth",
      prUrl: "https://github.com/octocat/demo-app/pull/42",
      changedFiles: SAMPLE_CHANGED_FILES,
      status: "completed",
      summary: "Verified 1 patch.",
      errorMessage: "Bearer supersecretbearertoken12345",
      totalTokens: 1500,
      estimatedCostUsd: "0.004200",
      durationMs: 2100,
      createdAt: new Date("2026-04-03T10:15:00.000Z"),
      findings: [
        {
          id: "44444444-4444-4444-8444-000000000001",
          reviewId: "33333333-3333-4333-8333-000000000001",
          filePath: "src/auth/session.ts",
          startLine: 14,
          endLine: 17,
          severity: "critical",
          category: "security",
          title: "Empty token accepted",
          explanation: "Returns true when token is empty.",
          proposedDiff: "- return true;\n+ return false;",
          verificationStatus: "verified_pass",
          sandboxLogs:
            "=== Test Attempt 1 (PASSED, exit=0, 890ms) ===\nCloning with ghp_1234567890abcdef1234567890 and e2b_abcdef1234567890",
          attempts: 1,
        },
      ],
    };

    const detail = toPublicReviewDetail(record);
    expect(detail.sandboxRuntimeMs).toBe(890);
    expect(detail.errorMessage).toBe("Bearer [REDACTED]");
    expect(detail.findings[0]?.sandboxLogs).not.toContain(
      "ghp_1234567890abcdef1234567890",
    );
    expect(detail.findings[0]?.sandboxLogs).not.toContain(
      "e2b_abcdef1234567890",
    );
    expect(detail.findings[0]?.sandboxLogs).toContain("[REDACTED]");
  });
});
