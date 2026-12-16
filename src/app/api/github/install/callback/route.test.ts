import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  INSTALL_PENDING_COOKIE,
  createPendingInstallCookie,
} from "@/lib/github/install-state";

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

describe("/api/github/install/callback", () => {
  const origAppId = process.env.GITHUB_APP_ID;
  const origKey = process.env.GITHUB_APP_PRIVATE_KEY;
  const origSecret = process.env.BETTER_AUTH_SECRET;

  afterAll(() => {
    if (origAppId === undefined) delete process.env.GITHUB_APP_ID;
    else process.env.GITHUB_APP_ID = origAppId;
    if (origKey === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY;
    else process.env.GITHUB_APP_PRIVATE_KEY = origKey;
    if (origSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = origSecret;
  });

  beforeEach(() => {
    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_APP_PRIVATE_KEY = "test-pem";
    process.env.BETTER_AUTH_SECRET = "test-secret";
    getServerSession.mockReset();
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    getGitHubAppClient.mockReset();
    getRepoStore.mockReset();
  });

  it("redirects unauthenticated visitors to /login", async () => {
    getServerSession.mockResolvedValue(null);

    const response = await GET(
      new NextRequest(
        "http://localhost:3000/api/github/install/callback?installation_id=55&setup_action=install",
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("handles setup_action=request cleanly", async () => {
    const response = await GET(
      new NextRequest(
        "http://localhost:3000/api/github/install/callback?setup_action=request",
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard/repos?install_status=requested",
    );
  });

  it("rejects invalid installation_id", async () => {
    const response = await GET(
      new NextRequest(
        "http://localhost:3000/api/github/install/callback?installation_id=abc",
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard/repos?install_error=invalid_installation",
    );
  });

  it("completes installation via mocked Octokit and redirects with installation_id", async () => {
    const upsertInstallation = vi.fn(async (_userId, input) => ({
      id: "inst-uuid",
      userId: "user_1",
      ...input,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    getRepoStore.mockReturnValue({
      findInstallation: vi.fn(async () => null),
      findUserGitHubAccountId: vi.fn(async () => "1001"),
      upsertInstallation,
    });
    getGitHubAppClient.mockReturnValue({
      getInstallation: vi.fn(async () => ({
        installationId: 77,
        accountId: 9001,
        accountLogin: "acme",
        accountType: "Organization",
        repositorySelection: "selected",
        suspendedAt: null,
      })),
    });

    const cookieValue = createPendingInstallCookie("user_1", {
      secret: "test-secret",
    })!;
    const request = new NextRequest(
      "http://localhost:3000/api/github/install/callback?installation_id=77&setup_action=install",
      { headers: { cookie: `${INSTALL_PENDING_COOKIE}=${cookieValue}` } },
    );

    const response = await GET(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard/repos?installation_id=77&install_status=connected",
    );
    expect(upsertInstallation).toHaveBeenCalledWith("user_1", {
      installationId: 77,
      accountLogin: "acme",
      accountType: "Organization",
      repositorySelection: "selected",
    });
  });

  it("redirects with install_error=access_denied when installation belongs to another user", async () => {
    getRepoStore.mockReturnValue({
      findInstallation: vi.fn(async () => null),
      findUserGitHubAccountId: vi.fn(async () => "1001"),
      upsertInstallation: vi.fn(),
    });
    getGitHubAppClient.mockReturnValue({
      getInstallation: vi.fn(async () => ({
        installationId: 88,
        accountId: 2002,
        accountLogin: "someone-else",
        accountType: "User",
        repositorySelection: "all",
        suspendedAt: null,
      })),
    });

    const response = await GET(
      new NextRequest(
        "http://localhost:3000/api/github/install/callback?installation_id=88&setup_action=install",
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard/repos?install_error=access_denied",
    );
  });
});
