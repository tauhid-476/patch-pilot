import type {
  RepositoryStatus,
  ReviewStatus,
  VerificationStatus,
} from "@/db/schema";
import type { DiffSummary, ParsedDiffFile } from "./diff-parser";

export type TimelineStepId =
  | "webhook"
  | "rag_context"
  | "llm_review"
  | "e2b_sandbox"
  | "verified";

export type TimelineStepStatus =
  | "completed"
  | "active"
  | "failed"
  | "skipped"
  | "pending";

export type ReviewTimelineStep = {
  id: TimelineStepId;
  index: string;
  label: string;
  status: TimelineStepStatus;
  detail: string;
  durationMs: number | null;
};

export type SideBySideCell = {
  lineNumber: number | null;
  text: string;
  type: "context" | "removed" | "added";
};

export type SideBySideDiffRow = {
  kind: "context" | "change";
  left: SideBySideCell | null;
  right: SideBySideCell | null;
};

export type SideBySideDiffHunk = {
  header: string;
  rows: SideBySideDiffRow[];
};

export type SideBySideDiffFile = {
  filePath: string;
  hunks: SideBySideDiffHunk[];
};

const TEST_ATTEMPT_DURATION_RE =
  /===\s*Test Attempt\s+\d+\s*\([^)]*?,\s*(\d+)ms\)\s*===/gi;
const HUNK_HEADER_RE =
  /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/;

/**
 * Formats a duration in milliseconds into a compact human-readable mono label.
 */
export function formatDuration(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs)) return "—";
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
  return `${(durationMs / 1000).toFixed(1)}s`;
}

/**
 * Formats a decimal USD cost string into a compact dollar amount.
 */
export function formatUsdCost(raw: string | null): string | null {
  if (raw === null) return null;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) return null;
  return parsed < 0.01 ? `$${parsed.toFixed(4)}` : `$${parsed.toFixed(2)}`;
}

/**
 * Formats an ISO timestamp string in `YYYY-MM-DD HH:mm UTC`.
 */
export function formatUtcTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * Extracts and sums recorded E2B test-run durations from persisted sandbox logs.
 * Returns `null` when no timed test attempt headers are present.
 */
export function extractSandboxRuntimeMs(
  findings: readonly { sandboxLogs: string | null }[],
): number | null {
  let totalMs = 0;
  let foundAny = false;

  for (const finding of findings) {
    if (!finding.sandboxLogs) continue;
    TEST_ATTEMPT_DURATION_RE.lastIndex = 0;
    let match: RegExpExecArray | null = TEST_ATTEMPT_DURATION_RE.exec(
      finding.sandboxLogs,
    );
    while (match !== null) {
      const value = Number.parseInt(match[1]!, 10);
      if (Number.isFinite(value) && value >= 0) {
        totalMs += value;
        foundAny = true;
      }
      match = TEST_ATTEMPT_DURATION_RE.exec(finding.sandboxLogs);
    }
  }

  return foundAny ? totalMs : null;
}

function isRagFailureMessage(errorMessage: string | null): boolean {
  if (!errorMessage) return false;
  const lower = errorMessage.toLowerCase();
  return (
    lower.includes("embedding") ||
    lower.includes("rag") ||
    lower.includes("chunk") ||
    lower.includes("vector")
  );
}

export type BuildReviewTimelineInput = {
  status: ReviewStatus;
  deliveryId: string | null;
  errorMessage: string | null;
  changedFiles: readonly ParsedDiffFile[];
  diffSummary: DiffSummary;
  durationMs: number | null;
  repoStatus: RepositoryStatus;
  repoLastIndexedCommit: string | null;
  findings: readonly {
    verificationStatus: VerificationStatus;
    attempts: number;
  }[];
  sandboxRuntimeMs: number | null;
};

/**
 * Derives the ordered 5-stage pipeline timeline (`Webhook → RAG Context →
 * LLM Review → E2B Sandbox → Verified`) from review and finding states.
 */
export function buildReviewTimeline(
  review: BuildReviewTimelineInput,
): ReviewTimelineStep[] {
  const reviewableFilesCount = review.changedFiles.filter(
    (file) => !file.isBinary && file.hunks.length > 0,
  ).length;

  const webhookDetail =
    review.diffSummary.fileCount > 0
      ? `${review.diffSummary.fileCount} ${
          review.diffSummary.fileCount === 1 ? "file" : "files"
        } parsed (+${review.diffSummary.totalAdditions}/-${review.diffSummary.totalDeletions})`
      : review.deliveryId
        ? `Delivery ${review.deliveryId}`
        : "Pull request diff ingested";

  const webhookStep: ReviewTimelineStep = {
    id: "webhook",
    index: "01",
    label: "Webhook",
    status: "completed",
    detail: webhookDetail,
    durationMs: null,
  };

  if (review.status === "pending") {
    return [
      webhookStep,
      {
        id: "rag_context",
        index: "02",
        label: "RAG Context",
        status: "pending",
        detail: "Queued for hybrid AST + vector retrieval",
        durationMs: null,
      },
      {
        id: "llm_review",
        index: "03",
        label: "LLM Review",
        status: "pending",
        detail: "Waiting for retrieved repository context",
        durationMs: null,
      },
      {
        id: "e2b_sandbox",
        index: "04",
        label: "E2B Sandbox",
        status: "pending",
        detail: "Awaiting findings to verify",
        durationMs: null,
      },
      {
        id: "verified",
        index: "05",
        label: "Verified",
        status: "pending",
        detail: "Pending pipeline completion",
        durationMs: null,
      },
    ];
  }

  if (review.status === "running") {
    return [
      webhookStep,
      {
        id: "rag_context",
        index: "02",
        label: "RAG Context",
        status: "active",
        detail:
          review.repoStatus === "indexed"
            ? "Querying indexed AST symbols and vector chunks"
            : "Preparing diff context for review",
        durationMs: null,
      },
      {
        id: "llm_review",
        index: "03",
        label: "LLM Review",
        status: "pending",
        detail: "Analyzing changed hunks for bugs and vulnerabilities",
        durationMs: null,
      },
      {
        id: "e2b_sandbox",
        index: "04",
        label: "E2B Sandbox",
        status: "pending",
        detail: "Awaiting structured findings",
        durationMs: null,
      },
      {
        id: "verified",
        index: "05",
        label: "Verified",
        status: "pending",
        detail: "Pending sandbox verdict",
        durationMs: null,
      },
    ];
  }

  if (review.status === "failed") {
    const ragFailed = isRagFailureMessage(review.errorMessage);
    const reason = review.errorMessage ?? "Review execution failed.";

    return [
      webhookStep,
      {
        id: "rag_context",
        index: "02",
        label: "RAG Context",
        status: ragFailed ? "failed" : "completed",
        detail: ragFailed
          ? reason
          : review.repoStatus === "indexed"
            ? "Hybrid context retrieved"
            : "Proceeded without indexed chunks",
        durationMs: null,
      },
      {
        id: "llm_review",
        index: "03",
        label: "LLM Review",
        status: ragFailed ? "pending" : "failed",
        detail: ragFailed ? "Blocked by retrieval failure" : reason,
        durationMs: ragFailed ? null : review.durationMs,
      },
      {
        id: "e2b_sandbox",
        index: "04",
        label: "E2B Sandbox",
        status: "skipped",
        detail: "Not started due to upstream failure",
        durationMs: null,
      },
      {
        id: "verified",
        index: "05",
        label: "Verified",
        status: "failed",
        detail: "Review terminated before verification",
        durationMs: null,
      },
    ];
  }

  // review.status === "completed"
  const ragStep: ReviewTimelineStep =
    reviewableFilesCount === 0
      ? {
          id: "rag_context",
          index: "02",
          label: "RAG Context",
          status: "skipped",
          detail: "No non-binary diff hunks to query",
          durationMs: null,
        }
      : {
          id: "rag_context",
          index: "02",
          label: "RAG Context",
          status: "completed",
          detail:
            review.repoStatus === "indexed" || review.repoLastIndexedCommit
              ? `Hybrid retrieval across ${reviewableFilesCount} ${
                  reviewableFilesCount === 1 ? "file" : "files"
                }`
              : `Diff-only context across ${reviewableFilesCount} ${
                  reviewableFilesCount === 1 ? "file" : "files"
                }`,
          durationMs: null,
        };

  const findingCount = review.findings.length;
  const llmStep: ReviewTimelineStep = {
    id: "llm_review",
    index: "03",
    label: "LLM Review",
    status: "completed",
    detail:
      findingCount === 0
        ? "No actionable bugs or security defects found"
        : `${findingCount} ${
            findingCount === 1 ? "finding" : "findings"
          } emitted`,
    durationMs: review.durationMs,
  };

  if (findingCount === 0) {
    return [
      webhookStep,
      ragStep,
      llmStep,
      {
        id: "e2b_sandbox",
        index: "04",
        label: "E2B Sandbox",
        status: "skipped",
        detail: "No findings required sandbox verification",
        durationMs: null,
      },
      {
        id: "verified",
        index: "05",
        label: "Verified",
        status: "completed",
        detail: "Clean review — zero findings to patch",
        durationMs: null,
      },
    ];
  }

  const pendingCount = review.findings.filter(
    (f) => f.verificationStatus === "pending",
  ).length;
  const passedCount = review.findings.filter(
    (f) => f.verificationStatus === "verified_pass",
  ).length;
  const failedCount = review.findings.filter(
    (f) => f.verificationStatus === "verification_failed",
  ).length;
  const skippedCount = review.findings.filter(
    (f) => f.verificationStatus === "skipped",
  ).length;
  const totalAttempts = review.findings.reduce(
    (sum, f) => sum + Math.max(0, f.attempts),
    0,
  );

  if (pendingCount > 0) {
    return [
      webhookStep,
      ragStep,
      llmStep,
      {
        id: "e2b_sandbox",
        index: "04",
        label: "E2B Sandbox",
        status: "active",
        detail: `Verifying ${pendingCount} pending ${
          pendingCount === 1 ? "finding" : "findings"
        } in Firecracker microVM`,
        durationMs: review.sandboxRuntimeMs,
      },
      {
        id: "verified",
        index: "05",
        label: "Verified",
        status: "pending",
        detail: "Awaiting sandbox test results",
        durationMs: null,
      },
    ];
  }

  if (passedCount === 0 && failedCount === 0 && skippedCount > 0) {
    return [
      webhookStep,
      ragStep,
      llmStep,
      {
        id: "e2b_sandbox",
        index: "04",
        label: "E2B Sandbox",
        status: "skipped",
        detail: `${skippedCount} ${
          skippedCount === 1 ? "finding" : "findings"
        } skipped from sandbox verification`,
        durationMs: null,
      },
      {
        id: "verified",
        index: "05",
        label: "Verified",
        status: "skipped",
        detail: "No fix verification executed",
        durationMs: null,
      },
    ];
  }

  if (passedCount === 0 && failedCount > 0) {
    return [
      webhookStep,
      ragStep,
      llmStep,
      {
        id: "e2b_sandbox",
        index: "04",
        label: "E2B Sandbox",
        status: "failed",
        detail: `${failedCount} ${
          failedCount === 1 ? "patch" : "patches"
        } failed tests (${totalAttempts} test ${
          totalAttempts === 1 ? "run" : "runs"
        })`,
        durationMs: review.sandboxRuntimeMs,
      },
      {
        id: "verified",
        index: "05",
        label: "Verified",
        status: "failed",
        detail: `0/${passedCount + failedCount} fixes verified in E2B`,
        durationMs: null,
      },
    ];
  }

  const sandboxParts: string[] = [];
  if (passedCount > 0) sandboxParts.push(`${passedCount} passed`);
  if (failedCount > 0) sandboxParts.push(`${failedCount} failed`);
  if (skippedCount > 0) sandboxParts.push(`${skippedCount} skipped`);

  return [
    webhookStep,
    ragStep,
    llmStep,
    {
      id: "e2b_sandbox",
      index: "04",
      label: "E2B Sandbox",
      status: "completed",
      detail: `${sandboxParts.join(" · ")} (${totalAttempts} test ${
        totalAttempts === 1 ? "run" : "runs"
      })`,
      durationMs: review.sandboxRuntimeMs,
    },
    {
      id: "verified",
      index: "05",
      label: "Verified",
      status: "completed",
      detail:
        failedCount > 0
          ? `${passedCount} verified pass · ${failedCount} failed`
          : `${passedCount} ${
              passedCount === 1 ? "fix" : "fixes"
            } verified in E2B Sandbox`,
      durationMs: null,
    },
  ];
}

function stripDiffPrefix(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/^"(.*)"$/, "$1");
  if (trimmed.startsWith("a/") || trimmed.startsWith("b/")) {
    return trimmed.slice(2);
  }
  return trimmed;
}

type MutableHunk = {
  header: string;
  oldLine: number;
  newLine: number;
  pendingDels: Array<{ lineNumber: number; text: string }>;
  pendingAdds: Array<{ lineNumber: number; text: string }>;
  rows: SideBySideDiffRow[];
};

function flushPendingChanges(hunk: MutableHunk): void {
  const maxLen = Math.max(hunk.pendingDels.length, hunk.pendingAdds.length);
  for (let i = 0; i < maxLen; i += 1) {
    const del = hunk.pendingDels[i] ?? null;
    const add = hunk.pendingAdds[i] ?? null;
    hunk.rows.push({
      kind: "change",
      left: del
        ? { lineNumber: del.lineNumber, text: del.text, type: "removed" }
        : null,
      right: add
        ? { lineNumber: add.lineNumber, text: add.text, type: "added" }
        : null,
    });
  }
  hunk.pendingDels = [];
  hunk.pendingAdds = [];
}

/**
 * Parses a unified diff (full `diff --git` patch, headerless `@@` hunks, or
 * raw `+`/`-` snippet) into aligned side-by-side diff rows grouped by file & hunk.
 */
export function parseSideBySideDiff(
  diffText: string,
  fallbackFilePath = "patch",
  fallbackStartLine = 1,
): SideBySideDiffFile[] {
  const trimmed = diffText.trim();
  if (!trimmed) return [];

  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  const files: SideBySideDiffFile[] = [];

  const state: {
    currentFile: SideBySideDiffFile | null;
    currentHunk: MutableHunk | null;
  } = {
    currentFile: null,
    currentHunk: null,
  };

  function ensureFile(filePath: string): SideBySideDiffFile {
    if (!state.currentFile || state.currentFile.filePath !== filePath) {
      const existing = files.find((f) => f.filePath === filePath);
      if (existing) {
        state.currentFile = existing;
      } else {
        state.currentFile = { filePath, hunks: [] };
        files.push(state.currentFile);
      }
    }
    return state.currentFile;
  }

  function finalizeHunk(): void {
    if (!state.currentHunk) return;
    flushPendingChanges(state.currentHunk);
    const targetFile = ensureFile(
      state.currentFile?.filePath ?? fallbackFilePath,
    );
    targetFile.hunks.push({
      header: state.currentHunk.header,
      rows: state.currentHunk.rows,
    });
    state.currentHunk = null;
  }

  for (const rawLine of lines) {
    if (rawLine.startsWith("diff --git ")) {
      finalizeHunk();
      const rest = rawLine.slice("diff --git ".length).trim();
      const bIndex = rest.lastIndexOf(" b/");
      const nextPath =
        bIndex !== -1 ? stripDiffPrefix(rest.slice(bIndex + 1)) : fallbackFilePath;
      state.currentFile = null;
      ensureFile(nextPath);
      continue;
    }

    if (rawLine.startsWith("--- ")) {
      continue;
    }

    if (rawLine.startsWith("+++ ")) {
      const candidate = rawLine.slice(4).trim();
      if (candidate !== "/dev/null") {
        const cleaned = stripDiffPrefix(candidate);
        if (state.currentFile && state.currentFile.hunks.length === 0) {
          state.currentFile.filePath = cleaned;
        } else {
          finalizeHunk();
          state.currentFile = null;
          ensureFile(cleaned);
        }
      }
      continue;
    }

    if (
      rawLine.startsWith("index ") ||
      rawLine.startsWith("new file mode ") ||
      rawLine.startsWith("deleted file mode ") ||
      rawLine.startsWith("similarity index ") ||
      rawLine.startsWith("rename from ") ||
      rawLine.startsWith("rename to ")
    ) {
      continue;
    }

    const headerMatch = HUNK_HEADER_RE.exec(rawLine);
    if (headerMatch) {
      finalizeHunk();
      const oldStart = Number.parseInt(headerMatch[1]!, 10);
      const newStart = Number.parseInt(headerMatch[3]!, 10);
      ensureFile(state.currentFile?.filePath ?? fallbackFilePath);
      state.currentHunk = {
        header: rawLine,
        oldLine: oldStart > 0 ? oldStart : 1,
        newLine: newStart > 0 ? newStart : 1,
        pendingDels: [],
        pendingAdds: [],
        rows: [],
      };
      continue;
    }

    if (rawLine.startsWith("\\ No newline at end of file")) {
      continue;
    }

    if (
      rawLine.startsWith("-") ||
      rawLine.startsWith("+") ||
      rawLine.startsWith(" ")
    ) {
      if (!state.currentHunk) {
        const start = Math.max(1, fallbackStartLine);
        ensureFile(state.currentFile?.filePath ?? fallbackFilePath);
        state.currentHunk = {
          header: `@@ -${start} +${start} @@`,
          oldLine: start,
          newLine: start,
          pendingDels: [],
          pendingAdds: [],
          rows: [],
        };
      }

      if (rawLine.startsWith("-")) {
        if (state.currentHunk.pendingAdds.length > 0) {
          flushPendingChanges(state.currentHunk);
        }
        state.currentHunk.pendingDels.push({
          lineNumber: state.currentHunk.oldLine,
          text: rawLine.slice(1),
        });
        state.currentHunk.oldLine += 1;
      } else if (rawLine.startsWith("+")) {
        state.currentHunk.pendingAdds.push({
          lineNumber: state.currentHunk.newLine,
          text: rawLine.slice(1),
        });
        state.currentHunk.newLine += 1;
      } else {
        flushPendingChanges(state.currentHunk);
        const text = rawLine.slice(1);
        state.currentHunk.rows.push({
          kind: "context",
          left: {
            lineNumber: state.currentHunk.oldLine,
            text,
            type: "context",
          },
          right: {
            lineNumber: state.currentHunk.newLine,
            text,
            type: "context",
          },
        });
        state.currentHunk.oldLine += 1;
        state.currentHunk.newLine += 1;
      }
    }
  }

  finalizeHunk();
  return files.filter((file) => file.hunks.length > 0);
}

/**
 * Converts parsed PR `changedFiles` hunks into side-by-side diff structures.
 */
export function parsedDiffFilesToSideBySide(
  changedFiles: readonly ParsedDiffFile[],
): SideBySideDiffFile[] {
  const result: SideBySideDiffFile[] = [];

  for (const file of changedFiles) {
    if (file.isBinary || file.hunks.length === 0) continue;
    const combinedDiff = file.hunks
      .map((hunk) => `${hunk.header}\n${hunk.content}`)
      .join("\n");
    const parsed = parseSideBySideDiff(combinedDiff, file.path);
    for (const entry of parsed) {
      result.push(entry);
    }
  }

  return result;
}
