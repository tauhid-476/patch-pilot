import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubApiError } from "@/lib/github/client";

const {
  getServerSession,
  getGitHubAppClient,
  getRepoStore,
  getChunkStore,
  getCredentialRepository,
  getAiPreferencesRepository,
  getEmbeddingsClient,
  indexRepository,
} = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getGitHubAppClient: vi.fn(),
  getRepoStore: vi.fn(),
  getChunkStore: vi.fn(),
  getCredentialRepository: vi.fn(),
  getAiPreferencesRepository: vi.fn(),
  getEmbeddingsClient: vi.fn(),
  indexRepository: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/github/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/github/client")>(
    "@/lib/github/client",
  );
  return { ...actual, getGitHubAppClient };
});
vi.mock("@/lib/repos/repository", () => ({ getRepoStore }));
vi.mock("@/lib/indexing/repository", () => ({ getChunkStore }));
vi.mock("@/lib/credentials/repository", () => ({ getCredentialRepository }));
vi.mock("@/lib/credentials/preferences-repository", () => ({
  getAiPreferencesRepository,
}));
vi.mock("@/lib/embeddings/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/embeddings/client")>(
    "@/lib/embeddings/client",
  );
  return { ...actual, getEmbeddingsClient };
});
vi.mock("@/lib/indexing/service", () => ({ indexRepository }));

import { GET, POST } from "./route";

function postRequest(body: unknown) {
  return new Request("http://localhost:3000/api/repos", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("/api/repos", () => {
  const origAppId = process.env.GITHUB_APP_ID;
  const origKey = process.env.GITHUB_APP_PRIVATE_KEY;

  afterAll(() => {
    if (origAppId === undefined) delete process.env.GITHUB_APP_ID;
    else process.env.GITHUB_APP_ID = origAppId;
    if (origKey === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY;
    else process.env.GITHUB_APP_PRIVATE_KEY = origKey;
  });

  beforeEach(() => {
    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_APP_PRIVATE_KEY = "test-pem";
    getServerSession.mockReset();
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    getGitHubAppClient.mockReset();
    getRepoStore.mockReset();
    getChunkStore.mockReset();
    getCredentialRepository.mockReset();
    getAiPreferencesRepository.mockReset();
    getEmbeddingsClient.mockReset();
    indexRepository.mockReset();
  });

  it("requires authentication for GET and POST", async () => {
    getServerSession.mockResolvedValue(null);

    expect((await GET()).status).toBe(401);
    expect(
      (await POST(postRequest({ installationId: 1, githubRepoId: 2 }))).status,
    ).toBe(401);
  });

  it("lists connected repositories for the authenticated user", async () => {
    getRepoStore.mockReturnValue({
      listRepositories: vi.fn(async () => [
        {
          id: "repo-1",
          userId: "user_1",
          installationId: 55,
          githubRepoId: 4201,
          owner: "octocat",
          name: "patch-pilot",
          defaultBranch: "main",
          lastIndexedCommit: null,
          embeddingProvider: null,
          embeddingModel: null,
          status: "pending",
          createdAt: new Date("2026-04-01T12:00:00.000Z"),
        },
      ]),
    });

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.repositories).toHaveLength(1);
    expect(body.repositories[0]).toMatchObject({
      owner: "octocat",
      name: "patch-pilot",
      defaultBranch: "main",
      status: "pending",
    });
  });

  it("connects a repository, indexes its files, and returns indexed metadata", async () => {
    const createRepository = vi.fn(async (input) => ({
      id: "repo-uuid-1",
      ...input,
      lastIndexedCommit: null,
      embeddingProvider: null,
      embeddingModel: null,
      status: input.status ?? "pending",
      chunkCount: 0,
      createdAt: new Date("2026-04-01T12:00:00.000Z"),
    }));

    getRepoStore.mockReturnValue({
      findInstallation: vi.fn(async () => ({
        id: "inst-1",
        userId: "user_1",
        installationId: 55,
        accountLogin: "octocat",
        accountType: "User",
        repositorySelection: "all",
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
      findRepositoryByOwnerName: vi.fn(async () => null),
      createRepository,
    });

    getGitHubAppClient.mockReturnValue({
      listInstallationRepositories: vi.fn(async () => [
        {
          id: 4201,
          name: "patch-pilot",
          fullName: "octocat/patch-pilot",
          owner: "octocat",
          defaultBranch: "main",
          private: false,
          htmlUrl: "https://github.com/octocat/patch-pilot",
          description: null,
          language: "TypeScript",
          updatedAt: null,
        },
      ]),
    });

    indexRepository.mockResolvedValue({
      repository: {
        id: "repo-uuid-1",
        installationId: 55,
        githubRepoId: 4201,
        owner: "octocat",
        name: "patch-pilot",
        fullName: "octocat/patch-pilot",
        defaultBranch: "main",
        lastIndexedCommit: "sha1234",
        embeddingProvider: "openai",
        embeddingModel: "text-embedding-3-small",
        status: "indexed",
        chunkCount: 8,
        createdAt: "2026-04-01T12:00:00.000Z",
      },
      summary: {
        filesTotal: 3,
        filesProcessed: 3,
        filesSkipped: 0,
        filesRemoved: 0,
        chunksWritten: 8,
        totalChunks: 8,
        commitSha: "sha1234",
        truncated: false,
        embeddingProvider: "openai",
        embeddingModel: "text-embedding-3-small",
      },
    });

    const response = await POST(
      postRequest({ installationId: 55, githubRepoId: 4201 }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(createRepository).toHaveBeenCalledWith({
      userId: "user_1",
      installationId: 55,
      githubRepoId: 4201,
      owner: "octocat",
      name: "patch-pilot",
      defaultBranch: "main",
      status: "pending",
    });
    expect(indexRepository).toHaveBeenCalledWith(
      expect.any(Object),
      { userId: "user_1", repoId: "repo-uuid-1" },
    );
    expect(body.repository).toMatchObject({
      owner: "octocat",
      name: "patch-pilot",
      defaultBranch: "main",
      status: "indexed",
      chunkCount: 8,
    });
  });

  it("keeps the repository connected with failed status if initial indexing errors", async () => {
    getRepoStore.mockReturnValue({
      findInstallation: vi.fn(async () => ({
        id: "inst-1",
        userId: "user_1",
        installationId: 55,
        accountLogin: "octocat",
        accountType: "User",
        repositorySelection: "all",
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
      findRepositoryByOwnerName: vi.fn(async () => null),
      createRepository: vi.fn(async (input) => ({
        id: "repo-uuid-2",
        ...input,
        lastIndexedCommit: null,
        embeddingProvider: null,
        embeddingModel: null,
        status: input.status ?? "pending",
        chunkCount: 0,
        createdAt: new Date("2026-04-01T12:00:00.000Z"),
      })),
    });

    getGitHubAppClient.mockReturnValue({
      listInstallationRepositories: vi.fn(async () => [
        {
          id: 4201,
          name: "patch-pilot",
          fullName: "octocat/patch-pilot",
          owner: "octocat",
          defaultBranch: "main",
          private: false,
          htmlUrl: "https://github.com/octocat/patch-pilot",
          description: null,
          language: "TypeScript",
          updatedAt: null,
        },
      ]),
    });

    indexRepository.mockRejectedValue(
      new GitHubApiError("GitHub rate limit reached.", 429),
    );

    const response = await POST(
      postRequest({ installationId: 55, githubRepoId: 4201 }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.repository.status).toBe("failed");
    expect(body.indexingError).toBe("GitHub rate limit reached.");
  });

  it("returns 409 when repository is already connected and 502 when Octokit fails", async () => {
    getRepoStore.mockReturnValue({
      findInstallation: vi.fn(async () => ({
        id: "inst-1",
        userId: "user_1",
        installationId: 55,
        accountLogin: "octocat",
        accountType: "User",
        repositorySelection: "all",
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
      findRepositoryByOwnerName: vi.fn(async () => ({
        id: "existing-id",
        userId: "user_1",
      })),
    });

    getGitHubAppClient.mockReturnValue({
      listInstallationRepositories: vi.fn(async () => [
        {
          id: 4201,
          name: "patch-pilot",
          fullName: "octocat/patch-pilot",
          owner: "octocat",
          defaultBranch: "main",
          private: false,
          htmlUrl: "https://github.com/octocat/patch-pilot",
          description: null,
          language: "TypeScript",
          updatedAt: null,
        },
      ]),
    });

    const conflict = await POST(
      postRequest({ installationId: 55, githubRepoId: 4201 }),
    );
    expect(conflict.status).toBe(409);

    getGitHubAppClient.mockReturnValue({
      listInstallationRepositories: vi.fn(async () => {
        throw new GitHubApiError("GitHub down", 502);
      }),
    });
    const octokitFail = await POST(
      postRequest({ installationId: 55, githubRepoId: 4201 }),
    );
    expect(octokitFail.status).toBe(502);
  });
});
