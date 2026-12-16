import { beforeEach, describe, expect, it, vi } from "vitest";
import { RepositoryNotFoundError } from "@/lib/repos/service";
import { SandboxAuthError } from "@/lib/sandbox/client";
import {
  MissingE2bKeyError,
  SandboxValidationError,
} from "@/lib/sandbox/harness";

const {
  getServerSession,
  getCredentialRepository,
  getRepoStore,
  getGitHubAppClient,
  isGitHubAppConfigured,
  createE2bSandboxClient,
  runSandboxBaseline,
} = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getCredentialRepository: vi.fn(),
  getRepoStore: vi.fn(),
  getGitHubAppClient: vi.fn(),
  isGitHubAppConfigured: vi.fn(),
  createE2bSandboxClient: vi.fn(),
  runSandboxBaseline: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/credentials/repository", () => ({ getCredentialRepository }));
vi.mock("@/lib/repos/repository", () => ({ getRepoStore }));
vi.mock("@/lib/github/client", () => ({ getGitHubAppClient }));
vi.mock("@/lib/github/config", async () => {
  const actual = await vi.importActual<typeof import("@/lib/github/config")>(
    "@/lib/github/config",
  );
  return { ...actual, isGitHubAppConfigured };
});
vi.mock("@/lib/sandbox/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/sandbox/client")>(
    "@/lib/sandbox/client",
  );
  return { ...actual, createE2bSandboxClient };
});
vi.mock("@/lib/sandbox/harness", async () => {
  const actual = await vi.importActual<typeof import("@/lib/sandbox/harness")>(
    "@/lib/sandbox/harness",
  );
  return { ...actual, runSandboxBaseline };
});

import { POST } from "./route";

const VALID_ID = "11111111-1111-4111-8111-111111111111";

function postRequest(body?: unknown) {
  return new Request(
    `http://localhost:3000/api/repos/${VALID_ID}/sandbox-smoke-test`,
    {
      method: "POST",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    },
  );
}

describe("POST /api/repos/[id]/sandbox-smoke-test", () => {
  beforeEach(() => {
    getServerSession.mockReset();
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    getCredentialRepository.mockReset();
    getRepoStore.mockReset();
    getGitHubAppClient.mockReset();
    isGitHubAppConfigured.mockReset();
    isGitHubAppConfigured.mockReturnValue(true);
    createE2bSandboxClient.mockReset();
    runSandboxBaseline.mockReset();
  });

  it("requires an authenticated session", async () => {
    getServerSession.mockResolvedValue(null);

    const response = await POST(postRequest(), {
      params: Promise.resolve({ id: VALID_ID }),
    });

    expect(response.status).toBe(401);
  });

  it("runs the sandbox smoke test and returns baseline + teardown details", async () => {
    runSandboxBaseline.mockResolvedValue({
      sandboxId: "sbx_smoke_1",
      credentialSource: "user",
      repoFullName: "octocat/patch-pilot",
      branch: "main",
      status: "passed",
      stage: "completed",
      clone: { ok: true, durationMs: 320, logs: "cloned" },
      install: {
        status: "passed",
        command: "pnpm install --frozen-lockfile",
        exitCode: 0,
        durationMs: 1200,
        logs: "installed",
      },
      baseline: {
        status: "passed",
        command: "pnpm test",
        exitCode: 0,
        stdout: "All 4 tests passed",
        stderr: "",
        logs: "All 4 tests passed",
        durationMs: 450,
      },
      teardown: { attempted: true, killed: true, durationMs: 40, error: null },
      totalDurationMs: 2010,
      errorMessage: null,
    });

    const response = await POST(
      postRequest({ branch: "main", testCommand: "pnpm test" }),
      { params: Promise.resolve({ id: VALID_ID }) },
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(runSandboxBaseline).toHaveBeenCalledWith(expect.any(Object), {
      userId: "user_1",
      repoId: VALID_ID,
      branch: "main",
      installCommand: undefined,
      testCommand: "pnpm test",
    });
    expect(body.result.sandboxId).toBe("sbx_smoke_1");
    expect(body.result.baseline.status).toBe("passed");
    expect(body.result.teardown.killed).toBe(true);
  });

  it("maps missing E2B key, invalid inputs, E2B auth failures, and 404 repo errors", async () => {
    runSandboxBaseline.mockRejectedValueOnce(new MissingE2bKeyError());
    const missingKey = await POST(postRequest(), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(missingKey.status).toBe(422);

    runSandboxBaseline.mockRejectedValueOnce(
      new SandboxAuthError("E2B rejected key", 401),
    );
    const badKey = await POST(postRequest(), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(badKey.status).toBe(422);

    runSandboxBaseline.mockRejectedValueOnce(
      new SandboxValidationError("Invalid git branch name."),
    );
    const badBranch = await POST(postRequest({ branch: "bad;cmd" }), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(badBranch.status).toBe(400);

    runSandboxBaseline.mockRejectedValueOnce(
      new RepositoryNotFoundError("Repository not found."),
    );
    const missingRepo = await POST(postRequest(), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(missingRepo.status).toBe(404);
  });
});
