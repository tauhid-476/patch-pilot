import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmbeddingsConfigurationError,
  EmbeddingsKeyError,
} from "@/lib/embeddings/client";
import { RepositoryNotFoundError } from "@/lib/repos/service";

const {
  getServerSession,
  getRepoStore,
  getChunkStore,
  getCredentialRepository,
  getAiPreferencesRepository,
  getEmbeddingsClient,
  hybridSearchRepository,
} = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getRepoStore: vi.fn(),
  getChunkStore: vi.fn(),
  getCredentialRepository: vi.fn(),
  getAiPreferencesRepository: vi.fn(),
  getEmbeddingsClient: vi.fn(),
  hybridSearchRepository: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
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
vi.mock("@/lib/search/hybrid", () => ({ hybridSearchRepository }));

import { POST } from "./route";

const VALID_ID = "11111111-1111-4111-8111-111111111111";

function searchRequest(body: unknown) {
  return new Request(`http://localhost:3000/api/repos/${VALID_ID}/search`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/repos/[id]/search", () => {
  beforeEach(() => {
    getServerSession.mockReset();
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    getRepoStore.mockReset();
    getChunkStore.mockReset();
    getCredentialRepository.mockReset();
    getAiPreferencesRepository.mockReset();
    getEmbeddingsClient.mockReset();
    hybridSearchRepository.mockReset();
  });

  it("requires authentication", async () => {
    getServerSession.mockResolvedValue(null);
    const res = await POST(searchRequest({ query: "verify" }), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(res.status).toBe(401);
  });

  it("returns ranked hybrid search results", async () => {
    hybridSearchRepository.mockResolvedValue({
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
        chunkCount: 4,
        createdAt: "2026-04-01T12:00:00.000Z",
      },
      query: "verify signature",
      embeddingProvider: "openai",
      embeddingModel: "text-embedding-3-small",
      totalChunks: 4,
      embeddedChunks: 4,
      emptyIndex: false,
      results: [
        {
          chunk: {
            id: "chunk-1",
            repoId: VALID_ID,
            filePath: "src/webhook.ts",
            fileHash: "a".repeat(64),
            symbolName: "verifySignature",
            startLine: 10,
            endLine: 25,
            language: "typescript",
            content: "export function verifySignature() {}",
          },
          rrfScore: 0.03278688524590164,
          vectorRank: 1,
          ftsRank: 1,
          cosineSimilarity: 0.91,
          ftsScore: 0.72,
        },
      ],
    });

    const res = await POST(
      searchRequest({ query: "verify signature", limit: 10 }),
      { params: Promise.resolve({ id: VALID_ID }) },
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.results).toHaveLength(1);
    expect(body.results[0].chunk.symbolName).toBe("verifySignature");
    expect(hybridSearchRepository).toHaveBeenCalledWith(expect.any(Object), {
      userId: "user_1",
      repoId: VALID_ID,
      query: "verify signature",
      limit: 10,
      language: undefined,
      filePath: undefined,
    });
  });

  it("surfaces missing/invalid key errors and 404 without crashing", async () => {
    hybridSearchRepository.mockRejectedValueOnce(
      new EmbeddingsConfigurationError("Missing OpenAI Embeddings key."),
    );
    const missingKey = await POST(searchRequest({ query: "auth" }), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(missingKey.status).toBe(422);
    expect(await missingKey.json()).toEqual({
      error: "Missing OpenAI Embeddings key.",
    });

    hybridSearchRepository.mockRejectedValueOnce(
      new EmbeddingsKeyError("Google AI rejected your embeddings key (HTTP 400)."),
    );
    const badKey = await POST(searchRequest({ query: "auth" }), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(badKey.status).toBe(422);

    hybridSearchRepository.mockRejectedValueOnce(
      new RepositoryNotFoundError("Repository not found."),
    );
    const notFound = await POST(searchRequest({ query: "auth" }), {
      params: Promise.resolve({ id: VALID_ID }),
    });
    expect(notFound.status).toBe(404);
  });
});
