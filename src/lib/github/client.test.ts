import { beforeEach, describe, expect, it, vi } from "vitest";

const { appRequestMock, installationRequestMock, getInstallationOctokitMock } =
  vi.hoisted(() => ({
    appRequestMock: vi.fn(),
    installationRequestMock: vi.fn(),
    getInstallationOctokitMock: vi.fn(),
  }));

vi.mock("@octokit/app", () => ({
  App: class MockApp {
    octokit = { request: appRequestMock };
    getInstallationOctokit = getInstallationOctokitMock;
    getInstallationUrl = vi.fn(async () => "https://github.com/apps/test/installations/new");
  },
}));

import { createOctokitGitHubClient } from "./client";
import { computeSha256 } from "../indexing/filter";

describe("createOctokitGitHubClient.fetchRepositoryFiles", () => {
  beforeEach(() => {
    appRequestMock.mockReset();
    installationRequestMock.mockReset();
    getInstallationOctokitMock.mockReset();
    getInstallationOctokitMock.mockResolvedValue({
      request: installationRequestMock,
    });
  });

  it("filters ignored paths and binary blobs and computes sha256 per file", async () => {
    const tsContent = "export function hello() { return 'hi'; }\n";
    const readmeContent = "# Demo\n\nDocs here.\n";
    const binaryBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0d, 0x0a]);

    installationRequestMock.mockImplementation(
      async (route: string, params: Record<string, unknown>) => {
        if (route === "GET /repos/{owner}/{repo}/branches/{branch}") {
          return {
            data: {
              commit: {
                sha: "commit-abc-123",
                commit: { tree: { sha: "tree-sha-1" } },
              },
            },
          };
        }
        if (route === "GET /repos/{owner}/{repo}/git/trees/{tree_sha}") {
          return {
            data: {
              truncated: false,
              tree: [
                { path: "node_modules/pkg/index.js", type: "blob", sha: "sha-nm", size: 50 },
                { path: "dist/out.js", type: "blob", sha: "sha-dist", size: 50 },
                { path: ".git/HEAD", type: "blob", sha: "sha-git", size: 20 },
                { path: "pnpm-lock.yaml", type: "blob", sha: "sha-lock", size: 500 },
                { path: "assets/logo.png", type: "blob", sha: "sha-png", size: 120 },
                { path: "src/index.ts", type: "blob", sha: "sha-ts", size: tsContent.length },
                { path: "src/binary.dat", type: "blob", sha: "sha-bin", size: binaryBytes.length },
                { path: "README.md", type: "blob", sha: "sha-readme", size: readmeContent.length },
                { path: "src", type: "tree", sha: "sha-dir" },
              ],
            },
          };
        }
        if (route === "GET /repos/{owner}/{repo}/git/blobs/{file_sha}") {
          if (params.file_sha === "sha-ts") {
            return {
              data: {
                encoding: "base64",
                content: Buffer.from(tsContent, "utf8").toString("base64"),
              },
            };
          }
          if (params.file_sha === "sha-bin") {
            return {
              data: {
                encoding: "base64",
                content: binaryBytes.toString("base64"),
              },
            };
          }
          if (params.file_sha === "sha-readme") {
            return {
              data: {
                encoding: "base64",
                content: Buffer.from(readmeContent, "utf8").toString("base64"),
              },
            };
          }
          throw new Error(`Unexpected blob fetch for ${String(params.file_sha)}`);
        }
        throw new Error(`Unexpected route ${route}`);
      },
    );

    const client = createOctokitGitHubClient({
      appId: "123",
      privateKey: "pem",
    });

    const snapshot = await client.fetchRepositoryFiles({
      installationId: 5001,
      owner: "octocat",
      repo: "demo",
      branch: "main",
    });

    expect(snapshot.commitSha).toBe("commit-abc-123");
    expect(snapshot.truncated).toBe(false);
    expect(snapshot.files.map((f) => f.path)).toEqual([
      "README.md",
      "src/index.ts",
    ]);
    expect(snapshot.files[0]).toMatchObject({
      path: "README.md",
      content: readmeContent,
      sha256: computeSha256(readmeContent),
    });
    expect(snapshot.files[1]).toMatchObject({
      path: "src/index.ts",
      content: tsContent,
      sha256: computeSha256(tsContent),
    });
  });

  it("handles an empty repository gracefully", async () => {
    installationRequestMock.mockRejectedValue(
      Object.assign(new Error("Git Repository is empty."), { status: 409 }),
    );

    const client = createOctokitGitHubClient({
      appId: "123",
      privateKey: "pem",
    });

    const snapshot = await client.fetchRepositoryFiles({
      installationId: 5001,
      owner: "octocat",
      repo: "empty-repo",
      branch: "main",
    });

    expect(snapshot).toEqual({
      commitSha: null,
      truncated: false,
      files: [],
    });
  });
});

describe("createOctokitGitHubClient.fetchPullRequestDiff", () => {
  beforeEach(() => {
    appRequestMock.mockReset();
    installationRequestMock.mockReset();
    getInstallationOctokitMock.mockReset();
    getInstallationOctokitMock.mockResolvedValue({
      request: installationRequestMock,
    });
  });

  it("fetches the raw unified diff using the GitHub diff media type", async () => {
    const sampleDiff = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n";
    installationRequestMock.mockResolvedValue({ data: sampleDiff });

    const client = createOctokitGitHubClient({
      appId: "123",
      privateKey: "pem",
    });

    const diff = await client.fetchPullRequestDiff({
      installationId: 5001,
      owner: "octocat",
      repo: "demo",
      prNumber: 42,
    });

    expect(diff).toBe(sampleDiff);
    expect(installationRequestMock).toHaveBeenCalledWith(
      "GET /repos/{owner}/{repo}/pulls/{pull_number}",
      expect.objectContaining({
        owner: "octocat",
        repo: "demo",
        pull_number: 42,
        headers: { accept: "application/vnd.github.v3.diff" },
      }),
    );
  });

  it("maps 404 PR errors to GitHubApiError", async () => {
    installationRequestMock.mockRejectedValue(
      Object.assign(new Error("Not Found"), { status: 404 }),
    );

    const client = createOctokitGitHubClient({
      appId: "123",
      privateKey: "pem",
    });

    await expect(
      client.fetchPullRequestDiff({
        installationId: 5001,
        owner: "octocat",
        repo: "demo",
        prNumber: 999,
      }),
    ).rejects.toMatchObject({ name: "GitHubApiError", status: 404 });
  });

  it("creates an installation access token for sandbox cloning", async () => {
    appRequestMock.mockResolvedValueOnce({
      data: { token: "ghs_test_install_token" },
    });

    const client = createOctokitGitHubClient({
      appId: "123",
      privateKey: "pem",
    });

    const token = await client.createInstallationToken?.(5001);
    expect(token).toBe("ghs_test_install_token");
    expect(appRequestMock).toHaveBeenCalledWith(
      "POST /app/installations/{installation_id}/access_tokens",
      expect.objectContaining({ installation_id: 5001 }),
    );
  });
});

describe("createOctokitGitHubClient.createPullRequestReview", () => {
  beforeEach(() => {
    appRequestMock.mockReset();
    installationRequestMock.mockReset();
    getInstallationOctokitMock.mockReset();
    getInstallationOctokitMock.mockResolvedValue({
      request: installationRequestMock,
    });
  });

  it("posts a PR review with inline suggestions using installation Octokit without calling createInstallationToken", async () => {
    installationRequestMock.mockResolvedValueOnce({
      data: {
        id: 98765,
        html_url: "https://github.com/octocat/demo/pull/42#pullrequestreview-98765",
      },
    });

    const client = createOctokitGitHubClient({
      appId: "123",
      privateKey: "SUPER_SECRET_PRIVATE_KEY",
    });

    const result = await client.createPullRequestReview?.({
      installationId: 5001,
      owner: "octocat",
      repo: "demo",
      prNumber: 42,
      commitId: "deadbeef123",
      body: "## PatchPilot Review",
      event: "COMMENT",
      comments: [
        {
          path: "src/math.ts",
          line: 2,
          side: "RIGHT",
          body: "Fix off-by-one",
        },
        {
          path: "src/auth.ts",
          startLine: 10,
          line: 14,
          side: "RIGHT",
          startSide: "RIGHT",
          body: "Validate token",
        },
      ],
    });

    expect(getInstallationOctokitMock).toHaveBeenCalledWith(5001);
    expect(appRequestMock).not.toHaveBeenCalled();
    expect(installationRequestMock).toHaveBeenCalledWith(
      "POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
      expect.objectContaining({
        owner: "octocat",
        repo: "demo",
        pull_number: 42,
        commit_id: "deadbeef123",
        body: "## PatchPilot Review",
        event: "COMMENT",
        comments: [
          {
            path: "src/math.ts",
            line: 2,
            side: "RIGHT",
            body: "Fix off-by-one",
          },
          {
            path: "src/auth.ts",
            line: 14,
            side: "RIGHT",
            start_line: 10,
            start_side: "RIGHT",
            body: "Validate token",
          },
        ],
      }),
    );
    expect(result).toEqual({
      reviewId: 98765,
      htmlUrl: "https://github.com/octocat/demo/pull/42#pullrequestreview-98765",
      commentsPosted: 2,
    });
  });

  it("maps 422 validation errors and never logs private keys or bearer tokens", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installationRequestMock.mockRejectedValueOnce(
      Object.assign(
        new Error("Unprocessable Entity: token ghs_leak_attempt_1234567890"),
        { status: 422 },
      ),
    );

    const client = createOctokitGitHubClient({
      appId: "123",
      privateKey: "PRIVATE_KEY_SECRET_ABC",
    });

    await expect(
      client.createPullRequestReview?.({
        installationId: 5001,
        owner: "octocat",
        repo: "demo",
        prNumber: 42,
        commitId: "deadbeef123",
        body: "## PatchPilot Review",
      }),
    ).rejects.toMatchObject({ name: "GitHubApiError", status: 422 });

    const logged = errorSpy.mock.calls.flat().join("\n");
    expect(logged).toContain("create_pull_request_review");
    expect(logged).not.toContain("ghs_leak_attempt_1234567890");
    expect(logged).not.toContain("PRIVATE_KEY_SECRET_ABC");
    errorSpy.mockRestore();
  });

  it("times out slow GitHub requests with a structured 504 GitHubApiError and logs without secrets", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    installationRequestMock.mockImplementationOnce(
      () => new Promise(() => {}),
    );

    const client = createOctokitGitHubClient(
      {
        appId: "123",
        privateKey: "PRIVATE_KEY_TIMEOUT_SECRET",
      },
      25,
    );

    await expect(
      client.fetchPullRequestDiff({
        installationId: 5001,
        owner: "octocat",
        repo: "demo",
        prNumber: 42,
      }),
    ).rejects.toMatchObject({
      name: "GitHubApiError",
      status: 504,
      code: "timeout",
      timedOut: true,
      operation: "fetch_pull_request_diff",
    });

    const logged = errorSpy.mock.calls.flat().join("\n");
    expect(logged).toContain("github.api_error");
    expect(logged).toContain("timeout");
    expect(logged).not.toContain("PRIVATE_KEY_TIMEOUT_SECRET");
    errorSpy.mockRestore();
  });
});
