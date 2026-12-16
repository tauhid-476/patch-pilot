import { describe, expect, it } from "vitest";
import { parseUnifiedDiff, summarizeParsedDiff } from "./diff-parser";

describe("parseUnifiedDiff", () => {
  it("returns an empty array for empty or whitespace-only diffs", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
    expect(parseUnifiedDiff("   \n\r\n  ")).toEqual([]);
  });

  it("parses multi-file, multi-hunk diffs with accurate line ranges and counts", () => {
    const diff = [
      "diff --git a/src/auth/session.ts b/src/auth/session.ts",
      "index 1111111..2222222 100644",
      "--- a/src/auth/session.ts",
      "+++ b/src/auth/session.ts",
      "@@ -10,6 +10,8 @@ export function validateSession(token: string) {",
      "   if (!token) {",
      "     return null;",
      "   }",
      "+  const trimmed = token.trim();",
      "+  if (!trimmed) return null;",
      "   return verifyJwt(token);",
      " }",
      "@@ -42,4 +44,3 @@ export function clearSession() {",
      "   const cookie = 'session=';",
      "-  return cookie + '; Max-Age=0';",
      "+  return cookie + '; Max-Age=0; HttpOnly';",
      " }",
      "diff --git a/src/utils/new-helper.ts b/src/utils/new-helper.ts",
      "new file mode 100644",
      "index 0000000..3333333",
      "--- /dev/null",
      "+++ b/src/utils/new-helper.ts",
      "@@ -0,0 +1,4 @@",
      "+export function clamp(n: number, min: number, max: number) {",
      "+  return Math.min(max, Math.max(min, n));",
      "+}",
      "+",
      "diff --git a/src/legacy/old-file.ts b/src/legacy/old-file.ts",
      "deleted file mode 100644",
      "index 4444444..0000000",
      "--- a/src/legacy/old-file.ts",
      "+++ /dev/null",
      "@@ -1,3 +0,0 @@",
      "-export const OLD = true;",
      "-export const VERSION = 1;",
      "-export default OLD;",
    ].join("\n");

    const files = parseUnifiedDiff(diff);

    expect(files).toHaveLength(3);

    // File 1: modified with 2 hunks
    expect(files[0]).toMatchObject({
      oldPath: "src/auth/session.ts",
      newPath: "src/auth/session.ts",
      path: "src/auth/session.ts",
      status: "modified",
      additions: 3,
      deletions: 1,
      isBinary: false,
    });
    expect(files[0]!.hunks).toHaveLength(2);
    expect(files[0]!.hunks[0]).toMatchObject({
      header: "@@ -10,6 +10,8 @@ export function validateSession(token: string) {",
      oldStart: 10,
      oldLines: 6,
      newStart: 10,
      newLines: 8,
      addedLineRange: { start: 13, end: 14 },
      removedLineRange: null,
      additions: 2,
      deletions: 0,
    });
    expect(files[0]!.hunks[1]).toMatchObject({
      header: "@@ -42,4 +44,3 @@ export function clearSession() {",
      oldStart: 42,
      oldLines: 4,
      newStart: 44,
      newLines: 3,
      addedLineRange: { start: 45, end: 45 },
      removedLineRange: { start: 43, end: 43 },
      additions: 1,
      deletions: 1,
    });

    // File 2: added file
    expect(files[1]).toMatchObject({
      oldPath: "src/utils/new-helper.ts",
      newPath: "src/utils/new-helper.ts",
      path: "src/utils/new-helper.ts",
      status: "added",
      additions: 4,
      deletions: 0,
      isBinary: false,
    });
    expect(files[1]!.hunks).toHaveLength(1);
    expect(files[1]!.hunks[0]).toMatchObject({
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: 4,
      addedLineRange: { start: 1, end: 4 },
      removedLineRange: null,
      additions: 4,
      deletions: 0,
    });

    // File 3: deleted file
    expect(files[2]).toMatchObject({
      oldPath: "src/legacy/old-file.ts",
      newPath: "src/legacy/old-file.ts",
      path: "src/legacy/old-file.ts",
      status: "deleted",
      additions: 0,
      deletions: 3,
      isBinary: false,
    });
    expect(files[2]!.hunks).toHaveLength(1);
    expect(files[2]!.hunks[0]).toMatchObject({
      oldStart: 1,
      oldLines: 3,
      newStart: 0,
      newLines: 0,
      addedLineRange: null,
      removedLineRange: { start: 1, end: 3 },
      additions: 0,
      deletions: 3,
    });

    expect(summarizeParsedDiff(files)).toEqual({
      fileCount: 3,
      totalHunks: 4,
      totalAdditions: 7,
      totalDeletions: 4,
    });
  });

  it("handles renamed files, omitted hunk line counts, binary diffs, and no-newline markers", () => {
    const diff = [
      "diff --git a/src/old-name.ts b/src/new-name.ts",
      "similarity index 92%",
      "rename from src/old-name.ts",
      "rename to src/new-name.ts",
      "--- a/src/old-name.ts",
      "+++ b/src/new-name.ts",
      "@@ -1 +1 @@",
      "-export const name = 'old';",
      "\\ No newline at end of file",
      "+export const name = 'new';",
      "\\ No newline at end of file",
      "diff --git a/src/pure-rename.ts b/src/pure-rename-dest.ts",
      "similarity index 100%",
      "rename from src/pure-rename.ts",
      "rename to src/pure-rename-dest.ts",
      "diff --git a/assets/logo.png b/assets/logo.png",
      "new file mode 100644",
      "index 0000000..5555555",
      "Binary files /dev/null and b/assets/logo.png differ",
      'diff --git "a/docs/my file.md" "b/docs/my file.md"',
      "index 6666666..7777777 100644",
      '--- "a/docs/my file.md"',
      '+++ "b/docs/my file.md"',
      "@@ -2,0 +3 @@",
      "+Added line",
    ].join("\r\n");

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(4);

    expect(files[0]).toMatchObject({
      oldPath: "src/old-name.ts",
      newPath: "src/new-name.ts",
      path: "src/new-name.ts",
      status: "renamed",
      additions: 1,
      deletions: 1,
    });
    expect(files[0]!.hunks[0]).toMatchObject({
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 1,
      addedLineRange: { start: 1, end: 1 },
      removedLineRange: { start: 1, end: 1 },
      additions: 1,
      deletions: 1,
    });

    expect(files[1]).toMatchObject({
      oldPath: "src/pure-rename.ts",
      newPath: "src/pure-rename-dest.ts",
      path: "src/pure-rename-dest.ts",
      status: "renamed",
      additions: 0,
      deletions: 0,
      hunks: [],
    });

    expect(files[2]).toMatchObject({
      path: "assets/logo.png",
      status: "added",
      isBinary: true,
      additions: 0,
      deletions: 0,
      hunks: [],
    });

    expect(files[3]).toMatchObject({
      path: "docs/my file.md",
      status: "modified",
      additions: 1,
      deletions: 0,
    });
    expect(files[3]!.hunks[0]).toMatchObject({
      oldStart: 2,
      oldLines: 0,
      newStart: 3,
      newLines: 1,
      addedLineRange: { start: 3, end: 3 },
      removedLineRange: null,
    });
  });

  it("handles lines inside hunks starting with --- or +++ without breaking file boundaries", () => {
    const diff = [
      "diff --git a/README.md b/README.md",
      "index 1111111..2222222 100644",
      "--- a/README.md",
      "+++ b/README.md",
      "@@ -1,2 +1,4 @@",
      " # Title",
      "+---",
      "+++ b/fake-marker",
      " body",
    ].join("\n");

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      path: "README.md",
      additions: 2,
      deletions: 0,
    });
    expect(files[0]!.hunks[0]).toMatchObject({
      addedLineRange: { start: 2, end: 3 },
    });
  });
});
