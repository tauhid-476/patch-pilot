import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SandboxSmokeTestPanel } from "./sandbox-smoke-test-panel";

const sampleRepo = {
  id: "11111111-1111-4111-8111-111111111111",
  installationId: 5001,
  githubRepoId: 4201,
  owner: "octocat",
  name: "patch-pilot",
  fullName: "octocat/patch-pilot",
  defaultBranch: "main",
  lastIndexedCommit: "abc1234",
  embeddingProvider: "openai" as const,
  embeddingModel: "text-embedding-3-small",
  status: "indexed" as const,
  chunkCount: 12,
  createdAt: "2026-04-01T12:00:00.000Z",
};

describe("SandboxSmokeTestPanel", () => {
  it("renders missing E2B key warning when no BYOK E2B credential is stored", () => {
    const html = renderToStaticMarkup(
      <SandboxSmokeTestPanel
        repositories={[sampleRepo]}
        selectedRepoId={sampleRepo.id}
        onSelectRepo={vi.fn()}
        hasE2bCredential={false}
      />,
    );

    expect(html).toContain("E2B sandbox smoke test");
    expect(html).toContain("E2B Key Missing");
    expect(html).toContain("Configure E2B key");
    expect(html).toContain("Sandbox smoke test");
  });

  it("renders baseline test results, redacted logs, and sandbox teardown confirmation", () => {
    const html = renderToStaticMarkup(
      <SandboxSmokeTestPanel
        repositories={[sampleRepo]}
        selectedRepoId={sampleRepo.id}
        onSelectRepo={vi.fn()}
        hasE2bCredential={true}
        initialResult={{
          sandboxId: "sbx_live_900",
          credentialSource: "user",
          repoFullName: "octocat/patch-pilot",
          branch: "main",
          status: "passed",
          stage: "completed",
          clone: { ok: true, durationMs: 410, logs: "Cloning into '/home/user/repo'..." },
          install: {
            status: "passed",
            command: "pnpm install --frozen-lockfile",
            exitCode: 0,
            durationMs: 1120,
            logs: "Packages: +18",
          },
          baseline: {
            status: "passed",
            command: "pnpm test",
            exitCode: 0,
            stdout: "Test Files 3 passed (3)",
            stderr: "",
            logs: "Test Files 3 passed (3)",
            durationMs: 530,
          },
          teardown: {
            attempted: true,
            killed: true,
            durationMs: 42,
            error: null,
          },
          totalDurationMs: 2102,
          errorMessage: null,
        }}
      />,
    );

    expect(html).toContain("BASELINE PASSED");
    expect(html).toContain("Sandbox killed (42ms)");
    expect(html).toContain("sbx_live_900");
    expect(html).toContain("pnpm install --frozen-lockfile");
    expect(html).toContain("pnpm test");
    expect(html).toContain("Test Files 3 passed (3)");
  });
});
