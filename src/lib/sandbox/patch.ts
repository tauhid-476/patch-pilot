import path from "node:path";

export class SandboxPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxPathError";
  }
}

export type PatchInput = {
  unifiedDiff?: string | null;
  search?: string | null;
  replace?: string | null;
  replaceAll?: boolean;
  newContent?: string | null;
};

export type PatchResult =
  | { ok: true; content: string; method: "unified_diff" | "search_replace" | "new_content" }
  | { ok: false; error: string };

/**
 * Resolves a repository-relative path inside `workdir`, rejecting traversal
 * attempts outside the cloned sandbox directory.
 */
export function resolveSandboxPath(workdir: string, filePath: string): string {
  const trimmed = filePath.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new SandboxPathError("File path must be a non-empty relative path.");
  }
  if (path.posix.isAbsolute(trimmed)) {
    throw new SandboxPathError("Absolute paths are not allowed; provide a repository-relative path.");
  }

  const normalizedWorkdir = path.posix.resolve(workdir);
  const resolved = path.posix.resolve(normalizedWorkdir, trimmed);
  if (
    resolved !== normalizedWorkdir &&
    !resolved.startsWith(`${normalizedWorkdir}/`)
  ) {
    throw new SandboxPathError(
      `Path "${filePath}" escapes the sandbox repository directory.`,
    );
  }

  return resolved;
}

/**
 * Normalizes a repository-relative path for display in unified diffs.
 */
export function normalizeRelativeRepoPath(filePath: string): string {
  return filePath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "");
}

type ParsedPatchHunk = {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: Array<{ type: "context" | "add" | "del"; text: string }>;
};

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

function parseUnifiedDiffHunks(diffText: string): ParsedPatchHunk[] {
  const rawLines = diffText.replace(/\r\n/g, "\n").split("\n");
  const hunks: ParsedPatchHunk[] = [];
  let current: ParsedPatchHunk | null = null;

  for (const line of rawLines) {
    const headerMatch = HUNK_HEADER_RE.exec(line);
    if (headerMatch) {
      if (current) hunks.push(current);
      current = {
        oldStart: Number.parseInt(headerMatch[1]!, 10),
        oldCount: headerMatch[2] !== undefined ? Number.parseInt(headerMatch[2], 10) : 1,
        newStart: Number.parseInt(headerMatch[3]!, 10),
        newCount: headerMatch[4] !== undefined ? Number.parseInt(headerMatch[4], 10) : 1,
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
      // Some LLMs omit the leading space on blank context lines inside hunks.
      current.lines.push({ type: "context", text: "" });
    }
  }

  if (current) {
    hunks.push(current);
  }
  return hunks;
}

function matchesAt(
  sourceLines: readonly string[],
  startIndex: number,
  expectedLines: readonly string[],
): boolean {
  if (startIndex < 0 || startIndex + expectedLines.length > sourceLines.length) {
    return false;
  }
  for (let i = 0; i < expectedLines.length; i += 1) {
    if (sourceLines[startIndex + i] !== expectedLines[i]) {
      return false;
    }
  }
  return true;
}

function findHunkMatchIndex(
  sourceLines: readonly string[],
  expectedOldLines: readonly string[],
  preferredIndex: number,
): number {
  if (expectedOldLines.length === 0) {
    return Math.min(Math.max(0, preferredIndex), sourceLines.length);
  }

  if (matchesAt(sourceLines, preferredIndex, expectedOldLines)) {
    return preferredIndex;
  }

  // Search nearby lines first (handles minor line-number drift from LLMs).
  const maxOffset = Math.max(sourceLines.length, 50);
  for (let offset = 1; offset <= maxOffset; offset += 1) {
    if (matchesAt(sourceLines, preferredIndex + offset, expectedOldLines)) {
      return preferredIndex + offset;
    }
    if (matchesAt(sourceLines, preferredIndex - offset, expectedOldLines)) {
      return preferredIndex - offset;
    }
  }

  return -1;
}

function applyUnifiedDiffToContent(
  originalContent: string,
  unifiedDiff: string,
): PatchResult {
  const hunks = parseUnifiedDiffHunks(unifiedDiff);
  if (hunks.length === 0) {
    return {
      ok: false,
      error:
        "Invalid unifiedDiff: no @@ hunk headers found. Provide a valid unified diff or use search/replace.",
    };
  }

  const normalized = originalContent.replace(/\r\n/g, "\n");
  const hadTrailingNewline = normalized.endsWith("\n");
  const sourceLines = normalized.split("\n");
  if (hadTrailingNewline) {
    sourceLines.pop();
  }

  let lines = [...sourceLines];
  let cumulativeDelta = 0;

  for (let idx = 0; idx < hunks.length; idx += 1) {
    const hunk = hunks[idx]!;
    const expectedOld = hunk.lines
      .filter((entry) => entry.type !== "add")
      .map((entry) => entry.text);
    const replacement = hunk.lines
      .filter((entry) => entry.type !== "del")
      .map((entry) => entry.text);

    const preferredIndex = Math.max(0, hunk.oldStart - 1 + cumulativeDelta);
    const matchIndex = findHunkMatchIndex(lines, expectedOld, preferredIndex);

    if (matchIndex === -1) {
      return {
        ok: false,
        error: `Unified diff hunk #${idx + 1} (@@ -${hunk.oldStart},${hunk.oldCount} @@) did not match current file contents. Call readFile and retry with exact lines or search/replace.`,
      };
    }

    lines = [
      ...lines.slice(0, matchIndex),
      ...replacement,
      ...lines.slice(matchIndex + expectedOld.length),
    ];
    cumulativeDelta += replacement.length - expectedOld.length;
  }

  const joined = lines.join("\n");
  const finalContent =
    hadTrailingNewline || (joined.length > 0 && originalContent === "")
      ? `${joined}\n`
      : joined;

  return { ok: true, content: finalContent, method: "unified_diff" };
}

/**
 * Applies a unified diff, exact search/replace edit, or full-file replacement
 * to `originalContent` without shelling out.
 */
export function applyPatchToContent(
  originalContent: string,
  patch: PatchInput,
): PatchResult {
  if (typeof patch.unifiedDiff === "string" && patch.unifiedDiff.trim()) {
    return applyUnifiedDiffToContent(originalContent, patch.unifiedDiff);
  }

  if (typeof patch.search === "string" && patch.search.length > 0) {
    if (typeof patch.replace !== "string") {
      return {
        ok: false,
        error: "When `search` is provided, `replace` must be a string.",
      };
    }

    const firstIdx = originalContent.indexOf(patch.search);
    if (firstIdx === -1) {
      return {
        ok: false,
        error:
          "The `search` snippet was not found verbatim in the file. Call readFile and copy the exact lines.",
      };
    }

    if (patch.replaceAll) {
      return {
        ok: true,
        content: originalContent.split(patch.search).join(patch.replace),
        method: "search_replace",
      };
    }

    const secondIdx = originalContent.indexOf(
      patch.search,
      firstIdx + patch.search.length,
    );
    if (secondIdx !== -1) {
      return {
        ok: false,
        error:
          "The `search` snippet matched multiple places in the file. Include more surrounding context or set replaceAll: true.",
      };
    }

    return {
      ok: true,
      content:
        originalContent.slice(0, firstIdx) +
        patch.replace +
        originalContent.slice(firstIdx + patch.search.length),
      method: "search_replace",
    };
  }

  if (typeof patch.newContent === "string") {
    return {
      ok: true,
      content: patch.newContent,
      method: "new_content",
    };
  }

  return {
    ok: false,
    error:
      "Provide one of `unifiedDiff`, `search` + `replace`, or `newContent`.",
  };
}

type DiffOp = {
  type: "equal" | "del" | "add";
  line: string;
};

function splitLinesForDiff(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (normalized.endsWith("\n")) {
    lines.pop();
  }
  return lines;
}

function computeLineDiffOps(
  oldLines: readonly string[],
  newLines: readonly string[],
): DiffOp[] {
  const m = oldLines.length;
  const n = newLines.length;

  // Guard against quadratic DP on very large files by trimming common prefix/suffix first.
  let prefix = 0;
  while (prefix < m && prefix < n && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < m - prefix &&
    suffix < n - prefix &&
    oldLines[m - 1 - suffix] === newLines[n - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midOld = oldLines.slice(prefix, m - suffix);
  const midNew = newLines.slice(prefix, n - suffix);
  const mm = midOld.length;
  const nn = midNew.length;

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({ type: "equal", line: oldLines[i]! });
  }

  if (mm * nn <= 400_000) {
    const dp = Array.from({ length: mm + 1 }, () => new Uint32Array(nn + 1));
    for (let i = mm - 1; i >= 0; i -= 1) {
      for (let j = nn - 1; j >= 0; j -= 1) {
        if (midOld[i] === midNew[j]) {
          dp[i]![j] = dp[i + 1]![j + 1]! + 1;
        } else {
          dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < mm && j < nn) {
      if (midOld[i] === midNew[j]) {
        ops.push({ type: "equal", line: midOld[i]! });
        i += 1;
        j += 1;
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        ops.push({ type: "del", line: midOld[i]! });
        i += 1;
      } else {
        ops.push({ type: "add", line: midNew[j]! });
        j += 1;
      }
    }
    while (i < mm) {
      ops.push({ type: "del", line: midOld[i]! });
      i += 1;
    }
    while (j < nn) {
      ops.push({ type: "add", line: midNew[j]! });
      j += 1;
    }
  } else {
    for (const line of midOld) ops.push({ type: "del", line });
    for (const line of midNew) ops.push({ type: "add", line });
  }

  for (let i = m - suffix; i < m; i += 1) {
    ops.push({ type: "equal", line: oldLines[i]! });
  }

  return ops;
}

/**
 * Generates a standard unified diff between `beforeContent` and `afterContent`
 * for a repository-relative `filePath`. Returns `""` when contents match.
 */
export function buildUnifiedDiff(
  filePath: string,
  beforeContent: string,
  afterContent: string,
  contextLines = 3,
): string {
  const relPath = normalizeRelativeRepoPath(filePath);
  const oldLines = splitLinesForDiff(beforeContent);
  const newLines = splitLinesForDiff(afterContent);
  const ops = computeLineDiffOps(oldLines, newLines);

  const changeIndices: number[] = [];
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i]!.type !== "equal") {
      changeIndices.push(i);
    }
  }
  if (changeIndices.length === 0) {
    return "";
  }

  // Group nearby changes into unified hunks with `contextLines` padding.
  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev.end + 1) {
      prev.end = end;
    } else {
      ranges.push({ start, end });
    }
  }

  // Precompute 1-based old/new line numbers at each op index.
  const oldLineAt: number[] = [];
  const newLineAt: number[] = [];
  let o = 1;
  let n = 1;
  for (let i = 0; i < ops.length; i += 1) {
    oldLineAt.push(o);
    newLineAt.push(n);
    const op = ops[i]!;
    if (op.type !== "add") o += 1;
    if (op.type !== "del") n += 1;
  }

  const out: string[] = [
    `diff --git a/${relPath} b/${relPath}`,
    `--- a/${relPath}`,
    `+++ b/${relPath}`,
  ];

  for (const range of ranges) {
    const slice = ops.slice(range.start, range.end + 1);
    const oldCount = slice.filter((op) => op.type !== "add").length;
    const newCount = slice.filter((op) => op.type !== "del").length;
    const oldStart = oldCount === 0 ? Math.max(0, oldLineAt[range.start]! - 1) : oldLineAt[range.start]!;
    const newStart = newCount === 0 ? Math.max(0, newLineAt[range.start]! - 1) : newLineAt[range.start]!;

    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      const prefix = op.type === "add" ? "+" : op.type === "del" ? "-" : " ";
      out.push(`${prefix}${op.line}`);
    }
  }

  return out.join("\n");
}
