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

import { GET } from "./route";

function routeContext(installationId: string) {
  return { params: Promise.resolve({ installationId }) };
}

describe("/api/github/installations/[installationId]/repositories", () => {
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

  it("requires auth and validates installationId", async () => {
    getServerSession.mockResolvedValue(null);
    const unauth = await GET(new Request("http://localhost"), routeContext("55"));
    expect(unauth.status).toBe(401);

    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    const badId = await GET(new Request("http://localhost"), routeContext("abc"));
    expect(badId.status).toBe(400);
  });

  it("returns 403 when user does not own the installation", async () => {
    getRepoStore.mockReturnValue({
      findInstallation: vi.fn(async () => null),
      findUserGitHubAccountId: vi.fn(async () => null),
    });
    getGitHubAppClient.mockReturnValue({});

    const response = await GET(
      new Request("http://localhost"),
      routeContext("55"),
    );

    expect(response.status).toBe(403);
  });

  it("returns accessible repos with connected status", async () => {
    getRepoStore.mockReturnValue({
      findInstallation: vi.fn(async () => ({
        id: "inst-1",
        userId: "user_1",
        installationId: 55,
        accountLogin: "octocat",
        accountType: "User",
        repositorySelection: "all",
        createdAt: new Date("2026-04-01T10:00:00.000Z"),
        updatedAt: new Date("2026-04-01T10:00:00.000Z"),
      })),
      listRepositories: vi.fn(async () => [
        {
          id: "repo-uuid-1",
          userId: "user_1",
          installationId: 55,
          githubRepoId: 4201,
          owner: "octocat",
          name: "demo",
          defaultBranch: "main",
          lastIndexedCommit: null,
          status: "pending",
          createdAt: new Date("2026-04-01T10:00:00.000Z"),
        },
      ]),
    });

    getGitHubAppClient.mockReturnValue({
      listInstallationRepositories: vi.fn(async () => [
        {
          id: 4201,
          name: "demo",
          fullName: "octocat/demo",
          owner: "octocat",
          defaultBranch: "main",
          private: false,
          htmlUrl: "https://github.com/octocat/demo",
          description: null,
          language: "TypeScript",
          updatedAt: null,
        },
        {
          id: 4202,
          name: "other",
          fullName: "octocat/other",
          owner: "octocat",
          defaultBranch: "main",
          private: true,
          htmlUrl: "https://github.com/octocat/other",
          description: null,
          language: "Python",
          updatedAt: null,
        },
      ]),
    });

    const response = await GET(
      new Request("http://localhost"),
      routeContext("55"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.repositories).toHaveLength(2);
    expect(body.repositories[0]).toMatchObject({
      fullName: "octocat/demo",
      connected: true,
      connectedRepoId: "repo-uuid-1",
    });
    expect(body.repositories[1]).toMatchObject({
      fullName: "octocat/other",
      connected: false,
      connectedRepoId: null,
    });
  });

  it("maps Octokit failures to clean error responses", async () => {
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
    });
    getGitHubAppClient.mockReturnValue({
      listInstallationRepositories: vi.fn(async () => {
        throw new GitHubApiError("GitHub upstream error", 502);
      }),
    });

    const response = await GET(
      new Request("http://localhost"),
      routeContext("55"),
    );

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "GitHub upstream error" });
  });
});
