import { describe, expect, it } from "vitest";
import { chunkFile, chunkLineWindow } from "./chunker";
import { computeSha256 } from "./filter";

describe("AST & line-window chunker", () => {
  it("chunks TypeScript functions, arrow exports, classes, methods, and types", async () => {
    const source = [
      'import { readFile } from "node:fs/promises";',
      "",
      "export interface UserRecord {",
      "  id: string;",
      "  name: string;",
      "}",
      "",
      "export function formatUser(user: UserRecord): string {",
      "  return `${user.id}:${user.name}`;",
      "}",
      "",
      "export const normalizeId = (raw: string) => raw.trim().toLowerCase();",
      "",
      "export class UserRepo {",
      "  private prefix: string;",
      "",
      "  constructor(prefix: string) {",
      "    this.prefix = prefix;",
      "  }",
      "",
      "  async findById(id: string) {",
      "    return `${this.prefix}:${id}`;",
      "  }",
      "}",
      "",
      "function localHelper(x: number) {",
      "  return x + 1;",
      "}",
    ].join("\n");

    const fileHash = computeSha256(source);
    const chunks = await chunkFile({
      filePath: "src/users.ts",
      content: source,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(6);
    for (const chunk of chunks) {
      expect(chunk.filePath).toBe("src/users.ts");
      expect(chunk.fileHash).toBe(fileHash);
      expect(chunk.language).toBe("typescript");
      expect(chunk.startLine).toBeGreaterThanOrEqual(1);
      expect(chunk.endLine).toBeGreaterThanOrEqual(chunk.startLine);
    }

    const bySymbol = new Map(chunks.map((c) => [c.symbolName, c]));
    expect(bySymbol.get("UserRecord")).toMatchObject({
      startLine: 3,
      endLine: 6,
    });
    expect(bySymbol.get("formatUser")).toMatchObject({
      startLine: 8,
      endLine: 10,
    });
    expect(bySymbol.get("normalizeId")).toMatchObject({
      startLine: 12,
      endLine: 12,
    });
    expect(bySymbol.get("UserRepo")).toMatchObject({
      startLine: 14,
      endLine: 24,
    });
    expect(bySymbol.get("UserRepo.constructor")).toMatchObject({
      startLine: 17,
      endLine: 19,
    });
    expect(bySymbol.get("UserRepo.findById")).toMatchObject({
      startLine: 21,
      endLine: 23,
    });
    expect(bySymbol.get("localHelper")).toMatchObject({
      startLine: 26,
      endLine: 28,
    });
    expect(bySymbol.get("formatUser")?.content).toContain("export function formatUser");
  });

  it("chunks TSX components with tsx grammar", async () => {
    const source = [
      "export function StatusBadge({ ok }: { ok: boolean }) {",
      "  return <span>{ok ? 'OK' : 'ERR'}</span>;",
      "}",
      "",
      "export const Panel = () => (",
      "  <section>",
      "    <h1>Metrics</h1>",
      "  </section>",
      ");",
    ].join("\n");

    const chunks = await chunkFile({
      filePath: "src/components/status.tsx",
      content: source,
    });

    expect(chunks.map((c) => c.symbolName)).toEqual(["StatusBadge", "Panel"]);
    expect(chunks[0]).toMatchObject({
      language: "tsx",
      startLine: 1,
      endLine: 3,
    });
    expect(chunks[1]).toMatchObject({
      language: "tsx",
      startLine: 5,
      endLine: 9,
    });
  });

  it("chunks JavaScript functions, classes, methods, and CommonJS exports", async () => {
    const source = [
      "function computeHash(value) {",
      "  return value.trim();",
      "}",
      "",
      "export class Cache {",
      "  get(key) {",
      "    return key;",
      "  }",
      "}",
      "",
      "export const sum = (a, b) => a + b;",
      "",
      "module.exports = { computeHash };",
    ].join("\n");

    const chunks = await chunkFile({
      filePath: "lib/cache.js",
      content: source,
    });

    const symbols = chunks.map((c) => c.symbolName);
    expect(symbols).toContain("computeHash");
    expect(symbols).toContain("Cache");
    expect(symbols).toContain("Cache.get");
    expect(symbols).toContain("sum");
    expect(symbols).toContain("module.exports");
    expect(chunks.every((c) => c.language === "javascript")).toBe(true);
  });

  it("chunks Python functions, async functions, decorated definitions, and class methods", async () => {
    const source = [
      "import os",
      "",
      "@lru_cache(maxsize=32)",
      "def load_config(path: str) -> dict:",
      "    def nested():",
      "        return path",
      "    return {'path': nested()}",
      "",
      "async def fetch_status(url: str):",
      "    return url",
      "",
      "class Client:",
      "    def __init__(self, token: str):",
      "        self.token = token",
      "",
      "    @staticmethod",
      "    def ping():",
      "        return 'pong'",
    ].join("\n");

    const chunks = await chunkFile({
      filePath: "worker/client.py",
      content: source,
    });

    const bySymbol = new Map(chunks.map((c) => [c.symbolName, c]));
    expect(bySymbol.has("nested")).toBe(false);
    expect(bySymbol.get("load_config")).toMatchObject({
      language: "python",
      startLine: 3,
      endLine: 7,
    });
    expect(bySymbol.get("load_config")?.content).toContain("@lru_cache");
    expect(bySymbol.get("fetch_status")).toMatchObject({
      language: "python",
      startLine: 9,
      endLine: 10,
    });
    expect(bySymbol.get("Client")).toMatchObject({
      language: "python",
      startLine: 12,
      endLine: 18,
    });
    expect(bySymbol.get("Client.__init__")).toMatchObject({
      language: "python",
      startLine: 13,
      endLine: 14,
    });
    expect(bySymbol.get("Client.ping")).toMatchObject({
      language: "python",
      startLine: 16,
      endLine: 18,
    });
    expect(bySymbol.get("Client.ping")?.content).toContain("@staticmethod");
  });

  it("falls back to sliding-window line chunks for unsupported text files", async () => {
    const lines = Array.from({ length: 12 }, (_, idx) => `line ${idx + 1}`);
    const content = lines.join("\n");

    const chunks = await chunkFile({
      filePath: "docs/guide.md",
      content,
      windowLines: 5,
      overlapLines: 2,
    });

    expect(chunks).toHaveLength(4);
    expect(chunks.map((c) => [c.startLine, c.endLine])).toEqual([
      [1, 5],
      [4, 8],
      [7, 11],
      [10, 12],
    ]);
    for (const chunk of chunks) {
      expect(chunk.symbolName).toBeNull();
      expect(chunk.language).toBe("markdown");
      expect(chunk.fileHash).toBe(computeSha256(content));
    }
    expect(chunks[0]?.content).toBe("line 1\nline 2\nline 3\nline 4\nline 5");
    expect(chunks[3]?.content).toBe("line 10\nline 11\nline 12");
  });

  it("falls back to line-window chunks for supported files with no extracted symbols", async () => {
    const source = [
      'import "./polyfill";',
      'console.log("booting");',
      'process.env.MODE = "test";',
    ].join("\n");

    const chunks = await chunkFile({
      filePath: "src/bootstrap.ts",
      content: source,
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      filePath: "src/bootstrap.ts",
      symbolName: null,
      startLine: 1,
      endLine: 3,
      language: "typescript",
      content: source,
    });
  });

  it("returns no chunks for empty or whitespace-only files", async () => {
    expect(
      await chunkFile({ filePath: "src/empty.ts", content: "   \n\n  " }),
    ).toEqual([]);
    expect(
      chunkLineWindow({
        filePath: "README.md",
        fileHash: computeSha256(""),
        language: "markdown",
        content: "\n\t\n",
      }),
    ).toEqual([]);
  });
});
