import { describe, expect, it } from "vitest";
import {
  computeSha256,
  detectLanguage,
  isAstSupportedLanguage,
  isBinaryBuffer,
  shouldIgnoreFilePath,
} from "./filter";

describe("file filtering & metadata helpers", () => {
  it("ignores node_modules, dist, .git, and build/cache directories at any depth", () => {
    expect(shouldIgnoreFilePath(".git/HEAD")).toBe(true);
    expect(shouldIgnoreFilePath(".git/objects/ab/1234")).toBe(true);
    expect(shouldIgnoreFilePath("node_modules/react/index.js")).toBe(true);
    expect(shouldIgnoreFilePath("packages/web/node_modules/zod/index.ts")).toBe(true);
    expect(shouldIgnoreFilePath("dist/index.js")).toBe(true);
    expect(shouldIgnoreFilePath("apps/api/dist/server.mjs")).toBe(true);
    expect(shouldIgnoreFilePath(".next/server/app.js")).toBe(true);
    expect(shouldIgnoreFilePath("src/__pycache__/app.cpython-312.pyc")).toBe(true);
    expect(shouldIgnoreFilePath(".venv/lib/python3.12/site.py")).toBe(true);
  });

  it("ignores lockfiles and binary/minified/sourcemap assets", () => {
    expect(shouldIgnoreFilePath("package-lock.json")).toBe(true);
    expect(shouldIgnoreFilePath("pnpm-lock.yaml")).toBe(true);
    expect(shouldIgnoreFilePath("yarn.lock")).toBe(true);
    expect(shouldIgnoreFilePath("packages/app/bun.lockb")).toBe(true);
    expect(shouldIgnoreFilePath("Cargo.lock")).toBe(true);
    expect(shouldIgnoreFilePath("poetry.lock")).toBe(true);
    expect(shouldIgnoreFilePath("uv.lock")).toBe(true);
    expect(shouldIgnoreFilePath("go.sum")).toBe(true);
    expect(shouldIgnoreFilePath("public/logo.png")).toBe(true);
    expect(shouldIgnoreFilePath("assets/hero.jpg")).toBe(true);
    expect(shouldIgnoreFilePath("fonts/geist.woff2")).toBe(true);
    expect(shouldIgnoreFilePath("vendor/parser.wasm")).toBe(true);
    expect(shouldIgnoreFilePath("archive/release.tar.gz")).toBe(true);
    expect(shouldIgnoreFilePath("data/local.sqlite")).toBe(true);
    expect(shouldIgnoreFilePath("static/bundle.min.js")).toBe(true);
    expect(shouldIgnoreFilePath("static/app.js.map")).toBe(true);
  });

  it("keeps source and text files", () => {
    expect(shouldIgnoreFilePath("src/app/page.tsx")).toBe(false);
    expect(shouldIgnoreFilePath("src/lib/indexing/chunker.ts")).toBe(false);
    expect(shouldIgnoreFilePath("scripts/migrate.py")).toBe(false);
    expect(shouldIgnoreFilePath("lib/utils.js")).toBe(false);
    expect(shouldIgnoreFilePath("README.md")).toBe(false);
    expect(shouldIgnoreFilePath("package.json")).toBe(false);
    expect(shouldIgnoreFilePath("Dockerfile")).toBe(false);
    expect(shouldIgnoreFilePath(".github/workflows/ci.yml")).toBe(false);
  });

  it("detects binary buffers via null bytes", () => {
    expect(isBinaryBuffer(Buffer.from("export const a = 1;\n", "utf8"))).toBe(false);
    expect(isBinaryBuffer(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0a]))).toBe(true);
  });

  it("computes deterministic sha256 digests and detects languages", () => {
    const hashA = computeSha256("hello\n");
    const hashB = computeSha256(Buffer.from("hello\n", "utf8"));
    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);

    expect(detectLanguage("src/index.ts")).toBe("typescript");
    expect(detectLanguage("src/button.tsx")).toBe("tsx");
    expect(detectLanguage("src/helper.mjs")).toBe("javascript");
    expect(detectLanguage("app/worker.py")).toBe("python");
    expect(detectLanguage("README.md")).toBe("markdown");
    expect(detectLanguage("config/settings.yml")).toBe("yaml");
    expect(detectLanguage("Dockerfile")).toBe("dockerfile");
    expect(detectLanguage("NOTES")).toBe("text");

    expect(isAstSupportedLanguage("typescript")).toBe(true);
    expect(isAstSupportedLanguage("tsx")).toBe(true);
    expect(isAstSupportedLanguage("javascript")).toBe(true);
    expect(isAstSupportedLanguage("python")).toBe(true);
    expect(isAstSupportedLanguage("markdown")).toBe(false);
  });
});
