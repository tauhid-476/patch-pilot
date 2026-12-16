import { beforeEach, describe, expect, it, vi } from "vitest";
import { RepositoryNotFoundError } from "@/lib/repos/service";

const { getServerSession, getRepoStore, getChunkStore, getRepositoryChunks } =
  vi.hoisted(() => ({
    getServerSession: vi.fn(),
    getRepoStore: vi.fn(),
    getChunkStore: vi.fn(),
    getRepositoryChunks: vi.fn(),
  }));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/repos/repository", () => ({ getRepoStore }));
vi.mock("@/lib/indexing/repository", () => ({ getChunkStore }));
vi.mock("@/lib/indexing/service", () => ({ getRepositoryChunks }));

import { GET } from "./route";

const VALID_ID = "11111111-1111-4111-8111-111111111111";

describe("GET /api/repos/[id]/chunks", () => {
  beforeEach(() => {
    getServerSession.mockReset();
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    getRepoStore.mockReset();
    getChunkStore.mockReset();
    getRepositoryChunks.mockReset();
  });

  it("requires authentication", async () => {
    getServerSession.mockResolvedValue(null);
    const res = await GET(
      new Request(`http://localhost:3000/api/repos/${VALID_ID}/chunks`),
      { params: Promise.resolve({ id: VALID_ID }) },
    );
    expect(res.status).toBe(401);
  });

  it("forwards query filters and returns repository chunks", async () => {
    getRepositoryChunks.mockResolvedValue({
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
        chunkCount: 2,
        createdAt: "2026-04-01T12:00:00.000Z",
      },
      files: [
        {
          filePath: "src/index.ts",
          fileHash: "f".repeat(64),
          language: "typescript",
          chunkCount: 2,
        },
      ],
      chunks: [
        {
          id: "chunk-1",
          repoId: VALID_ID,
          filePath: "src/index.ts",
          fileHash: "f".repeat(64),
          symbolName: "greet",
          startLine: 1,
          endLine: 3,
          language: "typescript",
          content: "export function greet() { return 'hi'; }",
        },
      ],
      total: 1,
    });

    const res = await GET(
      new Request(
        `http://localhost:3000/api/repos/${VALID_ID}/chunks?q=greet&language=typescript&limit=25&offset=0`,
      ),
      { params: Promise.resolve({ id: VALID_ID }) },
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(getRepositoryChunks).toHaveBeenCalledWith(expect.any(Object), {
      userId: "user_1",
      repoId: VALID_ID,
      q: "greet",
      language: "typescript",
      filePath: undefined,
      limit: 25,
      offset: 0,
    });
    expect(body.chunks).toHaveLength(1);
    expect(body.total).toBe(1);
  });

  it("maps RepositoryNotFoundError to 404", async () => {
    getRepositoryChunks.mockRejectedValue(
      new RepositoryNotFoundError("Repository not found."),
    );

    const res = await GET(
      new Request(`http://localhost:3000/api/repos/${VALID_ID}/chunks`),
      { params: Promise.resolve({ id: VALID_ID }) },
    );
    expect(res.status).toBe(404);
  });
});
