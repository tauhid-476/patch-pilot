import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { INSTALL_PENDING_COOKIE } from "@/lib/github/install-state";

const { getServerSession, getGitHubAppClient } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getGitHubAppClient: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/github/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/github/client")>(
    "@/lib/github/client",
  );
  return { ...actual, getGitHubAppClient };
});

import { GET } from "./route";

describe("/api/github/install", () => {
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
  });

  it("redirects unauthenticated visitors to /login", async () => {
    getServerSession.mockResolvedValue(null);

    const response = await GET(
      new NextRequest("http://localhost:3000/api/github/install"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("redirects with install_error=not_configured when GitHub App env vars are missing", async () => {
    delete process.env.GITHUB_APP_ID;

    const response = await GET(
      new NextRequest("http://localhost:3000/api/github/install"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard/repos?install_error=not_configured",
    );
  });

  it("sets signed pending cookie and redirects to GitHub App install URL", async () => {
    getGitHubAppClient.mockReturnValue({
      getInstallUrl: vi.fn(
        async () => "https://github.com/apps/patch-pilot/installations/new",
      ),
    });

    const response = await GET(
      new NextRequest("http://localhost:3000/api/github/install"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://github.com/apps/patch-pilot/installations/new",
    );
    expect(response.cookies.get(INSTALL_PENDING_COOKIE)?.value).toBeTruthy();
  });

  it("redirects with install_error=github_unreachable if Octokit fails", async () => {
    getGitHubAppClient.mockReturnValue({
      getInstallUrl: vi.fn(async () => {
        throw new Error("boom");
      }),
    });

    const response = await GET(
      new NextRequest("http://localhost:3000/api/github/install"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/dashboard/repos?install_error=github_unreachable",
    );
  });
});
