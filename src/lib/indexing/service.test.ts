import { describe, expect, it, vi } from "vitest";
import type { RepositoryStatus } from "@/db/schema";
import { GitHubApiError, type GitHubAppClient } from "@/lib/github/client";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import {
  RepositoryNotFoundError,
  RepositoryValidationError,
} from "@/lib/repos/service";
import type { CodeChunkDraft } from "./chunker";
import { computeSha256 } from "./filter";
import type {
  ChunkStore,
  RepoChunkFileSummary,
  RepoChunkQuery,
  StoredCodeChunk,
} from "./repository";
import { getRepositoryChunks, indexRepository } from "./service";

function createInMemoryHarness(initialRepo?: Partial<RepositoryRecord>) {
  const repo: RepositoryRecord = {
    id: "22222222-2222-4222-8222-000000000001",
    userId: "user_1",
    installationId: 5001,
    githubRepoId: 4201,
    owner: "octocat",
    name: "demo-app",
    defaultBranch: "main",
    lastIndexedCommit: null,
    status: "pending",
    chunkCount: 0,
    createdAt: new Date("2026-04-01T12:00:00.000Z"),
    ...initialRepo,
  };

  const repos: RepositoryRecord[] = [repo];
  const chunks: StoredCodeChunk[] = [];
  const statusHistory: RepositoryStatus[] = [];

  const repoStore = {
    async findRepositoryById(userId: string, repoId: string) {
      const found = repos.find((r) => r.userId === userId && r.id === repoId);
      if (!found) return null;
      return {
        ...found,
        chunkCount: chunks.filter((c) => c.repoId === found.id).length,
      };
    },
  } as unknown as RepoStore;

  const chunkStore: ChunkStore = {
    async setRepositoryIndexingStatus(repoId, status, lastIndexedCommit) {
      statusHistory.push(status);
      const target = repos.find((r) => r.id === repoId);
      if (target) {
        target.status = status;
        if (lastIndexedCommit !== undefined) {
          target.lastIndexedCommit = lastIndexedCommit;
        }
      }
    },
    async listFileHashesByRepo(repoId) {
      const map = new Map<string, string>();
      for (const chunk of chunks) {
        if (chunk.repoId === repoId) {
          map.set(chunk.filePath, chunk.fileHash);
        }
      }
      return map;
    },
    async deleteChunksForFiles(repoId, filePaths) {
      const targetSet = new Set(filePaths);
      for (let i = chunks.length - 1; i >= 0; i -= 1) {
        if (chunks[i]!.repoId === repoId && targetSet.has(chunks[i]!.filePath)) {
          chunks.splice(i, 1);
        }
      }
    },
    async insertChunks(repoId, drafts: CodeChunkDraft[]) {
      for (const draft of drafts) {
        chunks.push({
          id: `chunk-${chunks.length + 1}`,
          repoId,
          filePath: draft.filePath,
          fileHash: draft.fileHash,
          symbolName: draft.symbolName,
          startLine: draft.startLine,
          endLine: draft.endLine,
          language: draft.language,
          content: draft.content,
        });
      }
    },
    async countChunksByRepo(repoId) {
      return chunks.filter((c) => c.repoId === repoId).length;
    },
    async listRepoChunkFiles(repoId): Promise<RepoChunkFileSummary[]> {
      const byFile = new Map<string, RepoChunkFileSummary>();
      for (const chunk of chunks) {
        if (chunk.repoId !== repoId) continue;
        const existing = byFile.get(chunk.filePath);
        if (existing) {
          existing.chunkCount += 1;
        } else {
          byFile.set(chunk.filePath, {
            filePath: chunk.filePath,
            fileHash: chunk.fileHash,
            language: chunk.language,
            chunkCount: 1,
          });
        }
      }
      return [...byFile.values()].sort((a, b) =>
        a.filePath.localeCompare(b.filePath),
      );
    },
    async queryRepoChunks(repoId, query: RepoChunkQuery = {}) {
      let filtered = chunks.filter((c) => c.repoId === repoId);
      if (query.filePath) {
        filtered = filtered.filter((c) => c.filePath === query.filePath);
      }
      if (query.language && query.language !== "all") {
        filtered = filtered.filter((c) => c.language === query.language);
      }
      if (query.q?.trim()) {
        const needle = query.q.trim().toLowerCase();
        filtered = filtered.filter(
          (c) =>
            c.filePath.toLowerCase().includes(needle) ||
            (c.symbolName?.toLowerCase().includes(needle) ?? false),
        );
      }
      filtered.sort(
        (a, b) =>
          a.filePath.localeCompare(b.filePath) || a.startLine - b.startLine,
      );
      const offset = Math.max(0, query.offset ?? 0);
      const limit = Math.min(100, Math.max(1, query.limit ?? 50));
      return {
        total: filtered.length,
        chunks: filtered.slice(offset, offset + limit),
      };
    },
  };

  return { repo, chunks, statusHistory, repoStore, chunkStore };
}

function makeGitHubClient(
  files: Array<{ path: string; content: string }>,
  commitSha = "commit-111",
): GitHubAppClient {
  return {
    getInstallUrl: vi.fn(),
    getInstallation: vi.fn(),
    listAppInstallations: vi.fn(),
    listInstallationRepositories: vi.fn(),
    fetchRepositoryFiles: vi.fn(async () => ({
      commitSha,
      truncated: false,
      files: files.map((f) => ({
        path: f.path,
        content: f.content,
        sha256: computeSha256(f.content),
        size: Buffer.byteLength(f.content, "utf8"),
      })),
    })),
  };
}

describe("indexing service", () => {
  it("indexes TS, Python, and markdown fallback chunks with sha256 hashes", async () => {
    const harness = createInMemoryHarness();
    const tsCode = "export function add(a: number, b: number) {\n  return a + b;\n}\n";
    const pyCode = "def ping():\n    return 'pong'\n";
    const mdDoc = "# Overview\n\nSome documentation text.\n";

    const githubClient = makeGitHubClient(
      [
        { path: "src/math.ts", content: tsCode },
        { path: "worker/health.py", content: pyCode },
        { path: "README.md", content: mdDoc },
      ],
      "deadbeef1234",
    );

    const result = await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient,
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    expect(harness.statusHistory).toEqual(["indexing", "indexed"]);
    expect(result.repository.status).toBe("indexed");
    expect(result.repository.lastIndexedCommit).toBe("deadbeef1234");
    expect(result.repository.chunkCount).toBe(3);
    expect(result.summary).toMatchObject({
      filesTotal: 3,
      filesProcessed: 3,
      filesSkipped: 0,
      filesRemoved: 0,
      chunksWritten: 3,
      totalChunks: 3,
    });

    const tsChunk = harness.chunks.find((c) => c.filePath === "src/math.ts");
    expect(tsChunk).toMatchObject({
      symbolName: "add",
      language: "typescript",
      startLine: 1,
      endLine: 3,
      fileHash: computeSha256(tsCode),
    });

    const mdChunk = harness.chunks.find((c) => c.filePath === "README.md");
    expect(mdChunk).toMatchObject({
      symbolName: null,
      language: "markdown",
      startLine: 1,
      endLine: 3,
      fileHash: computeSha256(mdDoc),
    });
  });

  it("incrementally skips unchanged files, updates modified files, and removes deleted files", async () => {
    const harness = createInMemoryHarness();
    const unchangedTs = "export const VERSION = 1;\n";
    const originalPy = "def run():\n    return 1\n";
    const removedMd = "# Old doc\n";

    await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient(
          [
            { path: "src/version.ts", content: unchangedTs },
            { path: "app/run.py", content: originalPy },
            { path: "OLD.md", content: removedMd },
          ],
          "commit-1",
        ),
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    const unchangedChunkId = harness.chunks.find(
      (c) => c.filePath === "src/version.ts",
    )?.id;

    const updatedPy = "def run():\n    return 2\n\ndef extra():\n    return 3\n";
    const secondRun = await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient(
          [
            { path: "src/version.ts", content: unchangedTs },
            { path: "app/run.py", content: updatedPy },
          ],
          "commit-2",
        ),
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    expect(secondRun.summary).toMatchObject({
      filesTotal: 2,
      filesProcessed: 1,
      filesSkipped: 1,
      filesRemoved: 1,
      chunksWritten: 2,
      totalChunks: 3,
      commitSha: "commit-2",
    });

    // Unchanged file kept its exact chunk row untouched.
    expect(
      harness.chunks.find((c) => c.filePath === "src/version.ts")?.id,
    ).toBe(unchangedChunkId);
    // Removed file's chunks are deleted.
    expect(harness.chunks.some((c) => c.filePath === "OLD.md")).toBe(false);
    // Modified file has updated chunks & sha256.
    const pyChunks = harness.chunks.filter((c) => c.filePath === "app/run.py");
    expect(pyChunks.map((c) => c.symbolName)).toEqual(["run", "extra"]);
    expect(pyChunks[0]?.fileHash).toBe(computeSha256(updatedPy));
  });

  it("marks repository status as failed when GitHub file fetch throws", async () => {
    const harness = createInMemoryHarness();
    const githubClient = makeGitHubClient([]);
    githubClient.fetchRepositoryFiles = vi.fn(async () => {
      throw new GitHubApiError("GitHub unavailable", 502);
    });

    await expect(
      indexRepository(
        {
          repoStore: harness.repoStore,
          chunkStore: harness.chunkStore,
          githubClient,
        },
        { userId: "user_1", repoId: harness.repo.id },
      ),
    ).rejects.toThrow(GitHubApiError);

    expect(harness.repo.status).toBe("failed");
  });

  it("queries repository chunks with search and language filters while enforcing ownership", async () => {
    const harness = createInMemoryHarness();
    await indexRepository(
      {
        repoStore: harness.repoStore,
        chunkStore: harness.chunkStore,
        githubClient: makeGitHubClient([
          { path: "src/math.ts", content: "export function add(a: number, b: number) { return a + b; }\n" },
          { path: "worker/job.py", content: "def sync_data():\n    pass\n" },
        ]),
      },
      { userId: "user_1", repoId: harness.repo.id },
    );

    const pyOnly = await getRepositoryChunks(
      { repoStore: harness.repoStore, chunkStore: harness.chunkStore },
      { userId: "user_1", repoId: harness.repo.id, language: "python" },
    );
    expect(pyOnly.files).toHaveLength(2);
    expect(pyOnly.total).toBe(1);
    expect(pyOnly.chunks[0]?.symbolName).toBe("sync_data");

    await expect(
      getRepositoryChunks(
        { repoStore: harness.repoStore, chunkStore: harness.chunkStore },
        { userId: "user_1", repoId: "not-a-uuid" },
      ),
    ).rejects.toThrow(RepositoryValidationError);

    await expect(
      getRepositoryChunks(
        { repoStore: harness.repoStore, chunkStore: harness.chunkStore },
        { userId: "other_user", repoId: harness.repo.id },
      ),
    ).rejects.toThrow(RepositoryNotFoundError);
  });
});
