export type DiffFileStatus = "added" | "modified" | "deleted" | "renamed";

export type LineRange = {
  start: number;
  end: number;
};

export type DiffHunk = {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  addedLineRange: LineRange | null;
  removedLineRange: LineRange | null;
  content: string;
  additions: number;
  deletions: number;
};

export type ParsedDiffFile = {
  oldPath: string;
  newPath: string;
  path: string;
  status: DiffFileStatus;
  additions: number;
  deletions: number;
  isBinary: boolean;
  hunks: DiffHunk[];
};

export type DiffSummary = {
  fileCount: number;
  totalHunks: number;
  totalAdditions: number;
  totalDeletions: number;
};

const HUNK_HEADER_RE =
  /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    const inner = trimmed.slice(1, -1);
    return inner
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\")
      .replace(/\\t/g, "\t")
      .replace(/\\n/g, "\n");
  }
  return trimmed;
}

function stripDiffPrefix(rawPath: string, prefix: "a/" | "b/"): string {
  const unquoted = unquoteGitPath(rawPath);
  if (unquoted.startsWith(prefix)) {
    return unquoted.slice(prefix.length);
  }
  return unquoted;
}

function parseGitDiffHeaderPaths(
  line: string,
): { oldPath: string; newPath: string } | null {
  const rest = line.slice("diff --git ".length).trim();
  if (!rest) return null;

  const tokens: string[] = [];
  let i = 0;
  while (i < rest.length && tokens.length < 2) {
    while (i < rest.length && rest[i] === " ") i += 1;
    if (i >= rest.length) break;

    if (rest[i] === '"') {
      let end = i + 1;
      while (end < rest.length) {
        if (rest[end] === "\\" && end + 1 < rest.length) {
          end += 2;
          continue;
        }
        if (rest[end] === '"') {
          end += 1;
          break;
        }
        end += 1;
      }
      tokens.push(rest.slice(i, end));
      i = end;
    } else {
      // Unquoted paths may technically contain spaces if not quoted,
      // but git outputs `"a/..."` whenever escaping is needed. Still handle `a/... b/...`.
      const nextSpace = rest.indexOf(" b/", i);
      if (tokens.length === 0 && nextSpace !== -1) {
        tokens.push(rest.slice(i, nextSpace));
        i = nextSpace + 1;
      } else if (tokens.length === 0) {
        const space = rest.indexOf(" ", i);
        if (space === -1) {
          tokens.push(rest.slice(i));
          i = rest.length;
        } else {
          tokens.push(rest.slice(i, space));
          i = space + 1;
        }
      } else {
        tokens.push(rest.slice(i));
        i = rest.length;
      }
    }
  }

  if (tokens.length < 2) {
    return null;
  }

  return {
    oldPath: stripDiffPrefix(tokens[0]!, "a/"),
    newPath: stripDiffPrefix(tokens[1]!, "b/"),
  };
}

type HunkBuilder = {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  oldCursor: number;
  newCursor: number;
  minAdded: number | null;
  maxAdded: number | null;
  minRemoved: number | null;
  maxRemoved: number | null;
  additions: number;
  deletions: number;
  lines: string[];
};

type FileBuilder = {
  oldPath: string;
  newPath: string;
  status: DiffFileStatus;
  isBinary: boolean;
  hunks: DiffHunk[];
  currentHunk: HunkBuilder | null;
};

function finalizeHunk(builder: HunkBuilder): DiffHunk {
  return {
    header: builder.header,
    oldStart: builder.oldStart,
    oldLines: builder.oldLines,
    newStart: builder.newStart,
    newLines: builder.newLines,
    addedLineRange:
      builder.minAdded !== null && builder.maxAdded !== null
        ? { start: builder.minAdded, end: builder.maxAdded }
        : null,
    removedLineRange:
      builder.minRemoved !== null && builder.maxRemoved !== null
        ? { start: builder.minRemoved, end: builder.maxRemoved }
        : null,
    content: builder.lines.join("\n"),
    additions: builder.additions,
    deletions: builder.deletions,
  };
}

function finalizeFile(builder: FileBuilder): ParsedDiffFile {
  if (builder.currentHunk) {
    builder.hunks.push(finalizeHunk(builder.currentHunk));
    builder.currentHunk = null;
  }

  const additions = builder.hunks.reduce((sum, h) => sum + h.additions, 0);
  const deletions = builder.hunks.reduce((sum, h) => sum + h.deletions, 0);
  const canonicalPath =
    builder.status === "deleted"
      ? builder.oldPath || builder.newPath
      : builder.newPath || builder.oldPath;

  return {
    oldPath: builder.oldPath || canonicalPath,
    newPath: builder.newPath || canonicalPath,
    path: canonicalPath,
    status: builder.status,
    additions,
    deletions,
    isBinary: builder.isBinary,
    hunks: builder.hunks,
  };
}

/**
 * Parses a standard GitHub / git unified diff string into structured changed
 * files and hunks with accurate old/new line ranges.
 */
export function parseUnifiedDiff(rawDiff: string): ParsedDiffFile[] {
  const normalized = rawDiff.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }

  const lines = normalized.split("\n");
  const files: ParsedDiffFile[] = [];
  let currentFile: FileBuilder | null = null;
  let remainingOldLines = 0;
  let remainingNewLines = 0;

  const flushCurrentFile = () => {
    if (currentFile) {
      files.push(finalizeFile(currentFile));
      currentFile = null;
    }
    remainingOldLines = 0;
    remainingNewLines = 0;
  };

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      flushCurrentFile();
      const paths = parseGitDiffHeaderPaths(line);
      currentFile = {
        oldPath: paths?.oldPath ?? "",
        newPath: paths?.newPath ?? "",
        status: "modified",
        isBinary: false,
        hunks: [],
        currentHunk: null,
      };
      continue;
    }

    if (!currentFile) {
      continue;
    }

    // Check if we are currently inside a hunk body expecting more hunk lines.
    const insideHunkBody =
      currentFile.currentHunk !== null &&
      (remainingOldLines > 0 || remainingNewLines > 0);

    if (insideHunkBody && currentFile.currentHunk) {
      const hunk = currentFile.currentHunk;
      if (line.startsWith("\\ No newline at end of file")) {
        hunk.lines.push(line);
        continue;
      }

      if (line.startsWith("+")) {
        const lineNum = hunk.newCursor;
        hunk.minAdded =
          hunk.minAdded === null ? lineNum : Math.min(hunk.minAdded, lineNum);
        hunk.maxAdded =
          hunk.maxAdded === null ? lineNum : Math.max(hunk.maxAdded, lineNum);
        hunk.newCursor += 1;
        hunk.additions += 1;
        remainingNewLines = Math.max(0, remainingNewLines - 1);
        hunk.lines.push(line);
        continue;
      }

      if (line.startsWith("-")) {
        const lineNum = hunk.oldCursor;
        hunk.minRemoved =
          hunk.minRemoved === null
            ? lineNum
            : Math.min(hunk.minRemoved, lineNum);
        hunk.maxRemoved =
          hunk.maxRemoved === null
            ? lineNum
            : Math.max(hunk.maxRemoved, lineNum);
        hunk.oldCursor += 1;
        hunk.deletions += 1;
        remainingOldLines = Math.max(0, remainingOldLines - 1);
        hunk.lines.push(line);
        continue;
      }

      if (line.startsWith(" ") || line === "") {
        hunk.oldCursor += 1;
        hunk.newCursor += 1;
        remainingOldLines = Math.max(0, remainingOldLines - 1);
        remainingNewLines = Math.max(0, remainingNewLines - 1);
        hunk.lines.push(line);
        continue;
      }
    }

    if (
      currentFile.currentHunk &&
      line.startsWith("\\ No newline at end of file")
    ) {
      currentFile.currentHunk.lines.push(line);
      continue;
    }

    // File-level metadata headers (before or between hunks)
    if (line.startsWith("new file mode ")) {
      currentFile.status = "added";
      continue;
    }
    if (line.startsWith("deleted file mode ")) {
      currentFile.status = "deleted";
      continue;
    }
    if (line.startsWith("rename from ")) {
      currentFile.status = "renamed";
      currentFile.oldPath = unquoteGitPath(line.slice("rename from ".length));
      continue;
    }
    if (line.startsWith("rename to ")) {
      currentFile.status = "renamed";
      currentFile.newPath = unquoteGitPath(line.slice("rename to ".length));
      continue;
    }
    if (
      line.startsWith("Binary files ") ||
      line === "GIT binary patch"
    ) {
      currentFile.isBinary = true;
      continue;
    }
    if (line.startsWith("--- ")) {
      const target = line.slice(4).trim();
      if (target === "/dev/null") {
        currentFile.status = "added";
      } else {
        currentFile.oldPath = stripDiffPrefix(target, "a/");
      }
      continue;
    }
    if (line.startsWith("+++ ")) {
      const target = line.slice(4).trim();
      if (target === "/dev/null") {
        currentFile.status = "deleted";
      } else {
        currentFile.newPath = stripDiffPrefix(target, "b/");
      }
      continue;
    }

    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch) {
      if (currentFile.currentHunk) {
        currentFile.hunks.push(finalizeHunk(currentFile.currentHunk));
      }
      const oldStart = Number.parseInt(hunkMatch[1]!, 10);
      const oldLines =
        hunkMatch[2] !== undefined ? Number.parseInt(hunkMatch[2], 10) : 1;
      const newStart = Number.parseInt(hunkMatch[3]!, 10);
      const newLines =
        hunkMatch[4] !== undefined ? Number.parseInt(hunkMatch[4], 10) : 1;

      remainingOldLines = oldLines;
      remainingNewLines = newLines;
      currentFile.currentHunk = {
        header: line,
        oldStart,
        oldLines,
        newStart,
        newLines,
        oldCursor: oldStart,
        newCursor: newStart,
        minAdded: null,
        maxAdded: null,
        minRemoved: null,
        maxRemoved: null,
        additions: 0,
        deletions: 0,
        lines: [],
      };
      continue;
    }
  }

  flushCurrentFile();
  return files;
}

export function summarizeParsedDiff(files: ParsedDiffFile[]): DiffSummary {
  return files.reduce<DiffSummary>(
    (acc, file) => ({
      fileCount: acc.fileCount + 1,
      totalHunks: acc.totalHunks + file.hunks.length,
      totalAdditions: acc.totalAdditions + file.additions,
      totalDeletions: acc.totalDeletions + file.deletions,
    }),
    {
      fileCount: 0,
      totalHunks: 0,
      totalAdditions: 0,
      totalDeletions: 0,
    },
  );
}
