import { describe, expect, it, vi } from "vitest";
import {
  GitHubApiError,
  type GitHubAccessibleRepo,
  type GitHubAppClient,
  type GitHubInstallationDetails,
} from "@/lib/github/client";
import type {
  InstallationRecord,
  RepoStore,
  RepositoryRecord,
} from "./repository";
import {
  InstallationAccessError,
  RepositoryConflictError,
  RepositoryNotFoundError,
  RepositoryValidationError,
  completeGitHubAppInstall,
  connectRepository,
  disconnectRepository,
  listAccessibleRepositories,
  listUserInstallations,
  startGitHubAppInstall,
} from "./service";

function createInMemoryStore(options?: {
  githubAccountIds?: Record<string, string>;
}): RepoStore & {
  installations: InstallationRecord[];
  repos: RepositoryRecord[];
} {
  const installations: InstallationRecord[] = [];
  const repos: RepositoryRecord[] = [];
  const githubAccountIds = options?.githubAccountIds ?? { user_1: "1001" };

  return {
    installations,
    repos,
    async listInstallations(userId) {
      return installations.filter((item) => item.userId === userId);
    },
    async findInstallation(userId, installationId) {
      return (
        installations.find(
          (item) =>
            item.userId === userId && item.installationId === installationId,
        ) ?? null
      );
    },
    async upsertInstallation(userId, input) {
      const existing = installations.find(
        (item) =>
          item.userId === userId &&
          item.installationId === input.installationId,
      );
      const now = new Date("2026-04-01T12:00:00.000Z");
      if (existing) {
        Object.assign(existing, { ...input, updatedAt: now });
        return existing;
      }
      const created: InstallationRecord = {
        id: `11111111-1111-4111-8111-${String(installations.length + 1).padStart(12, "0")}`,
        userId,
        installationId: input.installationId,
        accountLogin: input.accountLogin,
        accountType: input.accountType,
        repositorySelection: input.repositorySelection,
        createdAt: now,
        updatedAt: now,
      };
      installations.push(created);
      return created;
    },
    async deleteInstallation(userId, installationId) {
      const idx = installations.findIndex(
        (item) =>
          item.userId === userId && item.installationId === installationId,
      );
      if (idx === -1) return false;
      installations.splice(idx, 1);
      return true;
    },
    async findUserGitHubAccountId(userId) {
      return githubAccountIds[userId] ?? null;
    },
    async listRepositories(userId) {
      return repos.filter((item) => item.userId === userId);
    },
    async countRepositories(userId) {
      return repos.filter((item) => item.userId === userId).length;
    },
    async findRepositoryById(userId, repoId) {
      return (
        repos.find((item) => item.userId === userId && item.id === repoId) ??
        null
      );
    },
    async findRepositoryByOwnerName(owner, name) {
      return (
        repos.find(
          (item) => item.owner === owner && item.name === name,
        ) ?? null
      );
    },
    async createRepository(input) {
      const created: RepositoryRecord = {
        id: `22222222-2222-4222-8222-${String(repos.length + 1).padStart(12, "0")}`,
        userId: input.userId,
        installationId: input.installationId,
        githubRepoId: input.githubRepoId,
        owner: input.owner,
        name: input.name,
        defaultBranch: input.defaultBranch,
        lastIndexedCommit: null,
        embeddingProvider: null,
        embeddingModel: null,
        status: input.status ?? "pending",
        chunkCount: 0,
        createdAt: new Date("2026-04-01T12:05:00.000Z"),
      };
      repos.push(created);
      return created;
    },
    async deleteRepository(userId, repoId) {
      const idx = repos.findIndex(
        (item) => item.userId === userId && item.id === repoId,
      );
      if (idx === -1) return false;
      repos.splice(idx, 1);
      return true;
    },
  };
}

const SAMPLE_USER_INSTALLATION: GitHubInstallationDetails = {
  installationId: 5001,
  accountId: 1001,
  accountLogin: "octocat",
  accountType: "User",
  repositorySelection: "selected",
  suspendedAt: null,
};

const SAMPLE_ORG_INSTALLATION: GitHubInstallationDetails = {
  installationId: 5002,
  accountId: 9001,
  accountLogin: "acme-corp",
  accountType: "Organization",
  repositorySelection: "all",
  suspendedAt: null,
};

const SAMPLE_REPOS: GitHubAccessibleRepo[] = [
  {
    id: 4201,
    name: "patch-pilot-demo",
    fullName: "octocat/patch-pilot-demo",
    owner: "octocat",
    defaultBranch: "main",
    private: false,
    htmlUrl: "https://github.com/octocat/patch-pilot-demo",
    description: "Demo repo",
    language: "TypeScript",
    updatedAt: "2026-04-01T10:00:00.000Z",
  },
  {
    id: 4202,
    name: "api-service",
    fullName: "octocat/api-service",
    owner: "octocat",
    defaultBranch: "develop",
    private: true,
    htmlUrl: "https://github.com/octocat/api-service",
    description: null,
    language: "Python",
    updatedAt: null,
  },
];

function createMockClient(
  overrides: Partial<GitHubAppClient> = {},
): GitHubAppClient {
  return {
    getInstallUrl: vi.fn(
      async () => "https://github.com/apps/patch-pilot/installations/new",
    ),
    getInstallation: vi.fn(async () => SAMPLE_USER_INSTALLATION),
    listAppInstallations: vi.fn(async () => [
      SAMPLE_USER_INSTALLATION,
      SAMPLE_ORG_INSTALLATION,
    ]),
    listInstallationRepositories: vi.fn(async () => SAMPLE_REPOS),
    fetchRepositoryFiles: vi.fn(async () => ({
      commitSha: null,
      truncated: false,
      files: [],
    })),
    fetchPullRequestDiff: vi.fn(async () => ""),
    ...overrides,
  };
}

describe("repos service", () => {
  it("starts GitHub App install flow and signs a pending cookie", async () => {
    const client = createMockClient();
    const result = await startGitHubAppInstall("user_1", client, {
      secret: "secret-key",
    });

    expect(result.installUrl).toBe(
      "https://github.com/apps/patch-pilot/installations/new",
    );
    expect(result.pendingCookie).toBeTruthy();
  });

  it("completes personal GitHub App install matching the user's GitHub account", async () => {
    const store = createInMemoryStore();
    const client = createMockClient();

    const result = await completeGitHubAppInstall(store, client, {
      userId: "user_1",
      installationId: 5001,
      setupAction: "install",
      hasValidPendingCookie: false,
    });

    expect(result).toEqual({
      status: "connected",
      installation: expect.objectContaining({
        installationId: 5001,
        accountLogin: "octocat",
        accountType: "User",
      }),
    });
    expect(store.installations).toHaveLength(1);
  });

  it("rejects personal installation owned by a different GitHub user", async () => {
    const store = createInMemoryStore({ githubAccountIds: { user_1: "9999" } });
    const client = createMockClient();

    await expect(
      completeGitHubAppInstall(store, client, {
        userId: "user_1",
        installationId: 5001,
        setupAction: "install",
        hasValidPendingCookie: true,
      }),
    ).rejects.toThrow(InstallationAccessError);
  });

  it("requires a valid pending cookie for new organization installations", async () => {
    const store = createInMemoryStore();
    const client = createMockClient({
      getInstallation: vi.fn(async () => SAMPLE_ORG_INSTALLATION),
    });

    await expect(
      completeGitHubAppInstall(store, client, {
        userId: "user_1",
        installationId: 5002,
        setupAction: "install",
        hasValidPendingCookie: false,
      }),
    ).rejects.toThrow(InstallationAccessError);

    const allowed = await completeGitHubAppInstall(store, client, {
      userId: "user_1",
      installationId: 5002,
      setupAction: "install",
      hasValidPendingCookie: true,
    });
    expect(allowed.status).toBe("connected");
  });

  it("handles setup_action=request without failing", async () => {
    const store = createInMemoryStore();
    const client = createMockClient();

    const result = await completeGitHubAppInstall(store, client, {
      userId: "user_1",
      installationId: 5002,
      setupAction: "request",
      hasValidPendingCookie: true,
    });

    expect(result).toEqual({ status: "requested", installation: null });
    expect(client.getInstallation).not.toHaveBeenCalled();
  });

  it("syncs personal installations and surfaces Octokit sync errors safely", async () => {
    const store = createInMemoryStore();
    const client = createMockClient();

    const synced = await listUserInstallations(store, "user_1", {
      sync: true,
      client,
    });
    expect(synced.syncError).toBeNull();
    expect(synced.installations).toHaveLength(1);
    expect(synced.installations[0]?.installationId).toBe(5001);

    const failingClient = createMockClient({
      listAppInstallations: vi.fn(async () => {
        throw new GitHubApiError("GitHub unavailable", 502);
      }),
    });
    const failed = await listUserInstallations(store, "user_1", {
      sync: true,
      client: failingClient,
    });
    expect(failed.syncError).toBe("GitHub unavailable");
    expect(failed.installations).toHaveLength(1);
  });

  it("lists accessible repos and marks already-connected ones", async () => {
    const store = createInMemoryStore();
    const client = createMockClient();

    await connectRepository(store, client, "user_1", {
      installationId: 5001,
      githubRepoId: 4201,
    });

    const result = await listAccessibleRepositories(store, client, "user_1", 5001);

    expect(result.repositories).toHaveLength(2);
    expect(result.repositories[0]).toMatchObject({
      fullName: "octocat/patch-pilot-demo",
      connected: true,
    });
    expect(result.repositories[1]).toMatchObject({
      fullName: "octocat/api-service",
      connected: false,
      connectedRepoId: null,
    });
  });

  it("connects a repository using authoritative GitHub metadata and prevents duplicates", async () => {
    const store = createInMemoryStore();
    const client = createMockClient();

    const connected = await connectRepository(store, client, "user_1", {
      installationId: 5001,
      githubRepoId: 4202,
    });

    expect(connected).toMatchObject({
      owner: "octocat",
      name: "api-service",
      defaultBranch: "develop",
      githubRepoId: 4202,
      installationId: 5001,
      status: "pending",
    });

    await expect(
      connectRepository(store, client, "user_1", {
        installationId: 5001,
        githubRepoId: 4202,
      }),
    ).rejects.toThrow(RepositoryConflictError);
  });

  it("rejects connecting a repo not present in the installation", async () => {
    const store = createInMemoryStore();
    const client = createMockClient();

    await expect(
      connectRepository(store, client, "user_1", {
        installationId: 5001,
        githubRepoId: 999999,
      }),
    ).rejects.toThrow(RepositoryNotFoundError);
  });

  it("removes stale installation when GitHub returns 404 for installation repos", async () => {
    const store = createInMemoryStore();
    await store.upsertInstallation("user_1", {
      installationId: 5001,
      accountLogin: "octocat",
      accountType: "User",
      repositorySelection: "selected",
    });
    const client = createMockClient({
      listInstallationRepositories: vi.fn(async () => {
        throw new GitHubApiError("Not found", 404);
      }),
    });

    await expect(
      listAccessibleRepositories(store, client, "user_1", 5001),
    ).rejects.toThrow(GitHubApiError);
    expect(store.installations).toHaveLength(0);
  });

  it("disconnects owned repository and rejects invalid or unowned ids", async () => {
    const store = createInMemoryStore();
    const client = createMockClient();

    const repo = await connectRepository(store, client, "user_1", {
      installationId: 5001,
      githubRepoId: 4201,
    });

    await expect(
      disconnectRepository(store, "user_1", "not-a-uuid"),
    ).rejects.toThrow(RepositoryValidationError);

    await expect(
      disconnectRepository(store, "other_user", repo.id),
    ).rejects.toThrow(RepositoryNotFoundError);

    await disconnectRepository(store, "user_1", repo.id);
    expect(store.repos).toHaveLength(0);
  });
});
