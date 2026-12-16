import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubApiError } from "@/lib/github/client";

const { getServerSession, getGitHubAppClient, getRepoStore } = vi.hoisted(
  () => ({
    getServerSession: vi.fn(),
    getGitHubAppClient: vi.fn(),
    getRepoStore: vi.fn(),
  }),
);

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/github/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/github/client")>(
    "@/lib/github/client",
  );
  return { ...actual, getGitHubAppClient };
});
vi.mock("@/lib/repos/repository", () => ({ getRepoStore }));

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

  it("connects a repository and writes a repositories row", async () => {
    const createRepository = vi.fn(async (input) => ({
      id: "repo-uuid-1",
      ...input,
      lastIndexedCommit: null,
      status: input.status ?? "pending",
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
    expect(body.repository).toMatchObject({
      owner: "octocat",
      name: "patch-pilot",
      defaultBranch: "main",
      status: "pending",
    });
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
