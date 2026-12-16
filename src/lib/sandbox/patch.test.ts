import { describe, expect, it } from "vitest";
import {
  applyPatchToContent,
  buildUnifiedDiff,
  resolveSandboxPath,
  SandboxPathError,
} from "./patch";

describe("sandbox patch utilities", () => {
  it("resolves relative paths inside workdir and blocks traversal", () => {
    expect(resolveSandboxPath("/home/user/repo", "src/math.ts")).toBe(
      "/home/user/repo/src/math.ts",
    );
    expect(resolveSandboxPath("/home/user/repo", "./src/lib/a.ts")).toBe(
      "/home/user/repo/src/lib/a.ts",
    );

    expect(() =>
      resolveSandboxPath("/home/user/repo", "../etc/passwd"),
    ).toThrow(SandboxPathError);
    expect(() =>
      resolveSandboxPath("/home/user/repo", "/etc/passwd"),
    ).toThrow(SandboxPathError);
  });

  it("applies unified diffs (including minor line offset drift) and generates exact unified diffs", () => {
    const before = [
      "export function add(a: number, b: number) {",
      "  return a - b;",
      "}",
      "",
    ].join("\n");

    const patch = [
      "--- a/src/math.ts",
      "+++ b/src/math.ts",
      "@@ -1,3 +1,3 @@",
      " export function add(a: number, b: number) {",
      "-  return a - b;",
      "+  return a + b;",
      " }",
    ].join("\n");

    const applied = applyPatchToContent(before, { unifiedDiff: patch });
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.method).toBe("unified_diff");
      expect(applied.content).toBe(
        [
          "export function add(a: number, b: number) {",
          "  return a + b;",
          "}",
          "",
        ].join("\n"),
      );

      const generated = buildUnifiedDiff("src/math.ts", before, applied.content);
      expect(generated).toContain("diff --git a/src/math.ts b/src/math.ts");
      expect(generated).toContain("--- a/src/math.ts");
      expect(generated).toContain("+++ b/src/math.ts");
      expect(generated).toContain("-  return a - b;");
      expect(generated).toContain("+  return a + b;");
    }
  });

  it("supports exact search/replace and rejects unmatched or ambiguous snippets", () => {
    const source = "const a = 1;\nconst b = 1;\n";

    const ambiguous = applyPatchToContent(source, {
      search: "= 1;",
      replace: "= 2;",
    });
    expect(ambiguous.ok).toBe(false);

    const unique = applyPatchToContent(source, {
      search: "const b = 1;",
      replace: "const b = 2;",
    });
    expect(unique).toEqual({
      ok: true,
      method: "search_replace",
      content: "const a = 1;\nconst b = 2;\n",
    });
  });
});
