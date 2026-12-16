import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HybridSearchPanel } from "./hybrid-search-panel";

describe("HybridSearchPanel", () => {
  it("renders empty-index prompt when repository has 0 chunks", () => {
    const html = renderToStaticMarkup(
      <HybridSearchPanel
        repositories={[
          {
            id: "11111111-1111-4111-8111-111111111111",
            installationId: 5001,
            githubRepoId: 4201,
            owner: "octocat",
            name: "patch-pilot",
            fullName: "octocat/patch-pilot",
            defaultBranch: "main",
            lastIndexedCommit: null,
            embeddingProvider: null,
            embeddingModel: null,
            status: "pending",
            chunkCount: 0,
            createdAt: "2026-04-01T12:00:00.000Z",
          },
        ]}
        selectedRepoId="11111111-1111-4111-8111-111111111111"
        onSelectRepo={vi.fn()}
        onTriggerIndex={vi.fn()}
        indexingRepoId={null}
      />,
    );

    expect(html).toContain("Hybrid Search");
    expect(html).toContain("Index octocat/patch-pilot to enable hybrid search");
    expect(html).toContain("Not embedded");
  });

  it("renders search controls, locked provider badge, and mismatch warning when workspace differs", () => {
    const html = renderToStaticMarkup(
      <HybridSearchPanel
        repositories={[
          {
            id: "11111111-1111-4111-8111-111111111111",
            installationId: 5001,
            githubRepoId: 4201,
            owner: "octocat",
            name: "patch-pilot",
            fullName: "octocat/patch-pilot",
            defaultBranch: "main",
            lastIndexedCommit: "abc1234",
            embeddingProvider: "openai",
            embeddingModel: "text-embedding-3-small",
            status: "indexed",
            chunkCount: 12,
            createdAt: "2026-04-01T12:00:00.000Z",
          },
        ]}
        selectedRepoId="11111111-1111-4111-8111-111111111111"
        onSelectRepo={vi.fn()}
        onTriggerIndex={vi.fn()}
        indexingRepoId={null}
        activeWorkspaceEmbeddingProvider="google"
      />,
    );

    expect(html).toContain("OpenAI · text-embedding-3-small · 1536d");
    expect(html).toContain("Vector space locked to OpenAI");
    expect(html).toContain("Re-index with Google AI");
    expect(html).toContain("Ready to search 12 chunks in octocat/patch-pilot.");
    expect(html).toContain("Hybrid codebase search query");
  });
});
