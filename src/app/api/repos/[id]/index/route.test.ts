import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EmbeddingsConfigurationError } from "@/lib/embeddings/client";
import {
  RepositoryNotFoundError,
  RepositoryValidationError,
} from "@/lib/repos/service";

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
vi.mock("@/lib/github/client", () => ({ getGitHubAppClient }));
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

import { POST } from "./route";

const VALID_ID = "11111111-1111-4111-8111-111111111111";

function postRequest(body?: unknown) {
  return new Request(`http://localhost:3000/api/repos/${VALID_ID}/index`, {
    method: "POST",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe("POST /api/repos/[id]/index", () => {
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

  it("requires authentication and GitHub App configuration", async () => {
    getServerSession.mockResolvedValue(null);
    const unauth = await POST(postRequest(), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(unauth.status).toBe(401);

    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    delete process.env.GITHUB_APP_ID;
    const unconfigured = await POST(postRequest(), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(unconfigured.status).toBe(503);
  });

  it("indexes the repository and returns summary", async () => {
    indexRepository.mockResolvedValue({
      repository: {
        id: VALID_ID,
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
        chunkCount: 14,
        createdAt: "2026-04-01T12:00:00.000Z",
      },
      summary: {
        filesTotal: 4,
        filesProcessed: 4,
        filesSkipped: 0,
        filesRemoved: 0,
        chunksWritten: 14,
        totalChunks: 14,
        commitSha: "abc1234",
        truncated: false,
        embeddingProvider: "openai",
        embeddingModel: "text-embedding-3-small",
      },
    });

    const response = await POST(
      postRequest({ force: true, embeddingProvider: "openai" }),
      { params: Promise.resolve({ id: VALID_ID }) },
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(indexRepository).toHaveBeenCalledWith(expect.any(Object), {
      userId: "user_1",
      repoId: VALID_ID,
      force: true,
      embeddingProvider: "openai",
    });
    expect(body.repository.status).toBe("indexed");
    expect(body.summary.totalChunks).toBe(14);
  });

  it("maps validation, missing embeddings key, and not-found errors", async () => {
    indexRepository.mockRejectedValueOnce(
      new RepositoryValidationError("Invalid repository id."),
    );
    const badId = await POST(postRequest(), {
      params: Promise.resolve({ id: "bad-id" }),
    });
    expect(badId.status).toBe(400);

    indexRepository.mockRejectedValueOnce(
      new EmbeddingsConfigurationError("Missing OpenAI Embeddings key."),
    );
    const missingKey = await POST(postRequest(), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(missingKey.status).toBe(422);
    expect(await missingKey.json()).toEqual({
      error: "Missing OpenAI Embeddings key.",
    });

    indexRepository.mockRejectedValueOnce(
      new RepositoryNotFoundError("Repository not found."),
    );
    const missing = await POST(postRequest(), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(missing.status).toBe(404);
  });
});
