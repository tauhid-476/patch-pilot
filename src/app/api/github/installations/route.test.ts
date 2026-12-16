import { NextRequest } from "next/server";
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

describe("/api/github/installations", () => {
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

  it("requires an authenticated session", async () => {
    getServerSession.mockResolvedValue(null);

    const response = await GET(
      new NextRequest("http://localhost:3000/api/github/installations"),
    );

    expect(response.status).toBe(401);
  });

  it("returns stored installations and syncs personal ones when ?sync=1", async () => {
    const stored: Array<{
      id: string;
      userId: string;
      installationId: number;
      accountLogin: string;
      accountType: string;
      repositorySelection: string;
      createdAt: Date;
      updatedAt: Date;
    }> = [];

    getRepoStore.mockReturnValue({
      findUserGitHubAccountId: vi.fn(async () => "1001"),
      upsertInstallation: vi.fn(async (userId, input) => {
        const record = {
          id: "inst-1",
          userId,
          ...input,
          createdAt: new Date("2026-04-01T10:00:00.000Z"),
          updatedAt: new Date("2026-04-01T10:00:00.000Z"),
        };
        stored.push(record);
        return record;
      }),
      listInstallations: vi.fn(async () => stored),
    });

    getGitHubAppClient.mockReturnValue({
      listAppInstallations: vi.fn(async () => [
        {
          installationId: 5001,
          accountId: 1001,
          accountLogin: "octocat",
          accountType: "User",
          repositorySelection: "all",
          suspendedAt: null,
        },
      ]),
    });

    const response = await GET(
      new NextRequest("http://localhost:3000/api/github/installations?sync=1"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.configured).toBe(true);
    expect(body.syncError).toBeNull();
    expect(body.installations).toHaveLength(1);
    expect(body.installations[0]).toMatchObject({
      installationId: 5001,
      accountLogin: "octocat",
    });
  });

  it("surfaces Octokit sync failure in syncError without crashing", async () => {
    getRepoStore.mockReturnValue({
      findUserGitHubAccountId: vi.fn(async () => "1001"),
      upsertInstallation: vi.fn(),
      listInstallations: vi.fn(async () => []),
    });
    getGitHubAppClient.mockReturnValue({
      listAppInstallations: vi.fn(async () => {
        throw new GitHubApiError("GitHub rate limited", 429);
      }),
    });

    const response = await GET(
      new NextRequest("http://localhost:3000/api/github/installations?sync=1"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.syncError).toBe("GitHub rate limited");
  });
});
