import type { RepositoryStatus } from "@/db/schema";
import type { EmbeddingProvider } from "@/lib/credentials/types";
import {
  GitHubApiError,
  type GitHubAccessibleRepo,
  type GitHubAppClient,
} from "@/lib/github/client";
import { createPendingInstallCookie } from "@/lib/github/install-state";
import { logGitHubEvent } from "@/lib/github/log";
import type {
  InstallationRecord,
  RepoStore,
  RepositoryRecord,
} from "./repository";

export type PublicInstallation = {
  id: string;
  installationId: number;
  accountLogin: string;
  accountType: string;
  repositorySelection: string;
  updatedAt: string;
};

export type PublicRepository = {
  id: string;
  installationId: number | null;
  githubRepoId: number;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  lastIndexedCommit: string | null;
  embeddingProvider: EmbeddingProvider | null;
  embeddingModel: string | null;
  isDemo?: boolean;
  status: RepositoryStatus;
  chunkCount: number;
  createdAt: string;
};

export type AccessibleRepository = GitHubAccessibleRepo & {
  connected: boolean;
  connectedRepoId: string | null;
};

export class InstallationAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InstallationAccessError";
  }
}

export class RepositoryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryValidationError";
  }
}

export class RepositoryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryConflictError";
  }
}

export class RepositoryNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryNotFoundError";
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function isValidUuid(raw: string): boolean {
  return UUID_PATTERN.test(raw);
}

export function toPublicInstallation(
  record: InstallationRecord,
): PublicInstallation {
  return {
    id: record.id,
    installationId: record.installationId,
    accountLogin: record.accountLogin,
    accountType: record.accountType,
    repositorySelection: record.repositorySelection,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toPublicRepository(record: RepositoryRecord): PublicRepository {
  return {
    id: record.id,
    installationId: record.installationId,
    githubRepoId: record.githubRepoId,
    owner: record.owner,
    name: record.name,
    fullName: `${record.owner}/${record.name}`,
    defaultBranch: record.defaultBranch,
    lastIndexedCommit: record.lastIndexedCommit,
    embeddingProvider: record.embeddingProvider ?? null,
    embeddingModel: record.embeddingModel ?? null,
    isDemo: Boolean(record.isDemo),
    status: record.status,
    chunkCount: record.chunkCount ?? 0,
    createdAt: record.createdAt.toISOString(),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code = "code" in error ? (error as { code?: unknown }).code : undefined;
  return code === "23505";
}

export async function startGitHubAppInstall(
  userId: string,
  client: GitHubAppClient,
  options: { secret?: string } = {},
): Promise<{ installUrl: string; pendingCookie: string | null }> {
  const installUrl = await client.getInstallUrl();
  const pendingCookie = createPendingInstallCookie(userId, options);
  return { installUrl, pendingCookie };
}

export type CompleteInstallInput = {
  userId: string;
  installationId: number;
  setupAction?: string | null;
  hasValidPendingCookie: boolean;
};

export type CompleteInstallResult =
  | { status: "requested"; installation: null }
  | { status: "connected"; installation: PublicInstallation };

export async function completeGitHubAppInstall(
  store: RepoStore,
  client: GitHubAppClient,
  input: CompleteInstallInput,
): Promise<CompleteInstallResult> {
  if (input.setupAction === "request") {
    return { status: "requested", installation: null };
  }

  const installation = await client.getInstallation(input.installationId);
  if (installation.suspendedAt) {
    throw new InstallationAccessError(
      `The GitHub App installation for ${installation.accountLogin} is suspended.`,
    );
  }

  const existing = await store.findInstallation(
    input.userId,
    input.installationId,
  );
  const userGitHubAccountId = await store.findUserGitHubAccountId(input.userId);

  if (!existing) {
    if (installation.accountType === "User") {
      if (userGitHubAccountId) {
        if (String(installation.accountId) !== userGitHubAccountId) {
          throw new InstallationAccessError(
            "This GitHub App installation belongs to a different GitHub account.",
          );
        }
      } else if (!input.hasValidPendingCookie) {
        throw new InstallationAccessError(
          "Could not verify ownership of this GitHub App installation.",
        );
      }
    } else if (!input.hasValidPendingCookie) {
      throw new InstallationAccessError(
        "Organization installations must be started from the PatchPilot dashboard.",
      );
    }
  }

  const stored = await store.upsertInstallation(input.userId, {
    installationId: installation.installationId,
    accountLogin: installation.accountLogin,
    accountType: installation.accountType,
    repositorySelection: installation.repositorySelection,
  });

  return {
    status: "connected",
    installation: toPublicInstallation(stored),
  };
}

/**
 * Lists installations linked to the user. When `sync` is requested, also
 * checks the platform GitHub App for personal installations matching the
 * user's verified GitHub OAuth `accountId`.
 */
export async function listUserInstallations(
  store: RepoStore,
  userId: string,
  options: { client?: GitHubAppClient; sync?: boolean } = {},
): Promise<{ installations: PublicInstallation[]; syncError: string | null }> {
  let syncError: string | null = null;

  if (options.sync && options.client) {
    try {
      const githubAccountId = await store.findUserGitHubAccountId(userId);
      if (githubAccountId) {
        const appInstallations = await options.client.listAppInstallations();
        for (const inst of appInstallations) {
          if (
            inst.accountType === "User" &&
            String(inst.accountId) === githubAccountId &&
            !inst.suspendedAt
          ) {
            await store.upsertInstallation(userId, {
              installationId: inst.installationId,
              accountLogin: inst.accountLogin,
              accountType: inst.accountType,
              repositorySelection: inst.repositorySelection,
            });
          }
        }
      }
    } catch (error) {
      logGitHubEvent("github.sync_installations_failed", {
        status: error instanceof GitHubApiError ? error.status : 502,
      });
      syncError =
        error instanceof GitHubApiError
          ? error.message
          : "Could not sync installations from GitHub.";
    }
  }

  const records = await store.listInstallations(userId);
  return {
    installations: records.map(toPublicInstallation),
    syncError,
  };
}

async function ensureInstallationAccess(
  store: RepoStore,
  client: GitHubAppClient,
  userId: string,
  installationId: number,
): Promise<InstallationRecord> {
  const existing = await store.findInstallation(userId, installationId);
  if (existing) {
    return existing;
  }

  const userGitHubAccountId = await store.findUserGitHubAccountId(userId);
  if (userGitHubAccountId) {
    const details = await client.getInstallation(installationId);
    if (
      details.accountType === "User" &&
      String(details.accountId) === userGitHubAccountId &&
      !details.suspendedAt
    ) {
      return store.upsertInstallation(userId, {
        installationId: details.installationId,
        accountLogin: details.accountLogin,
        accountType: details.accountType,
        repositorySelection: details.repositorySelection,
      });
    }
  }

  throw new InstallationAccessError(
    "You do not have access to this GitHub App installation.",
  );
}

export async function listAccessibleRepositories(
  store: RepoStore,
  client: GitHubAppClient,
  userId: string,
  installationId: number,
): Promise<{
  installation: PublicInstallation;
  repositories: AccessibleRepository[];
}> {
  const installation = await ensureInstallationAccess(
    store,
    client,
    userId,
    installationId,
  );

  let accessible: GitHubAccessibleRepo[];
  try {
    accessible = await client.listInstallationRepositories(installationId);
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) {
      await store.deleteInstallation(userId, installationId);
    }
    throw error;
  }

  const connected = await store.listRepositories(userId);
  const connectedByGithubId = new Map(
    connected.map((repo) => [repo.githubRepoId, repo.id]),
  );
  const connectedByFullName = new Map(
    connected.map((repo) => [`${repo.owner}/${repo.name}`.toLowerCase(), repo.id]),
  );

  return {
    installation: toPublicInstallation(installation),
    repositories: accessible.map((repo) => {
      const connectedRepoId =
        connectedByGithubId.get(repo.id) ??
        connectedByFullName.get(repo.fullName.toLowerCase()) ??
        null;
      return {
        ...repo,
        connected: Boolean(connectedRepoId),
        connectedRepoId,
      };
    }),
  };
}

export async function connectRepository(
  store: RepoStore,
  client: GitHubAppClient,
  userId: string,
  rawInput: { installationId: unknown; githubRepoId: unknown },
): Promise<PublicRepository> {
  const installationId = parsePositiveInt(rawInput.installationId);
  const githubRepoId = parsePositiveInt(rawInput.githubRepoId);

  if (!installationId || !githubRepoId) {
    throw new RepositoryValidationError(
      "A valid installationId and githubRepoId are required.",
    );
  }

  await ensureInstallationAccess(store, client, userId, installationId);
  const accessible = await client.listInstallationRepositories(installationId);
  const target = accessible.find((repo) => repo.id === githubRepoId);

  if (!target) {
    throw new RepositoryNotFoundError(
      "Selected repository is not accessible through this GitHub App installation.",
    );
  }

  const existing = await store.findRepositoryByOwnerName(
    target.owner,
    target.name,
  );
  if (existing) {
    throw new RepositoryConflictError(
      existing.userId === userId
        ? `${target.owner}/${target.name} is already connected.`
        : `${target.owner}/${target.name} is already connected to another workspace.`,
    );
  }

  try {
    const created = await store.createRepository({
      userId,
      installationId,
      githubRepoId: target.id,
      owner: target.owner,
      name: target.name,
      defaultBranch: target.defaultBranch,
      status: "pending",
    });

    return toPublicRepository(created);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new RepositoryConflictError(
        `${target.owner}/${target.name} is already connected.`,
      );
    }
    throw error;
  }
}

export async function listConnectedRepositories(
  store: RepoStore,
  userId: string,
): Promise<PublicRepository[]> {
  const records = await store.listRepositories(userId);
  return records.map(toPublicRepository);
}

export async function disconnectRepository(
  store: RepoStore,
  userId: string,
  repoId: string,
): Promise<void> {
  if (!isValidUuid(repoId)) {
    throw new RepositoryValidationError("Invalid repository id.");
  }

  const removed = await store.deleteRepository(userId, repoId);
  if (!removed) {
    throw new RepositoryNotFoundError("Repository not found.");
  }
}
