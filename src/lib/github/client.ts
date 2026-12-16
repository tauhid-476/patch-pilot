import { App } from "@octokit/app";
import { getGitHubAppConfig, type GitHubAppConfig } from "./config";
import { logGitHubEvent } from "./log";

export const GITHUB_TIMEOUT_MS = 10_000;
const MAX_PAGINATION_PAGES = 20;

export type GitHubInstallationDetails = {
  installationId: number;
  accountId: number;
  accountLogin: string;
  accountType: "User" | "Organization";
  repositorySelection: "all" | "selected";
  suspendedAt: string | null;
};

export type GitHubAccessibleRepo = {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  defaultBranch: string;
  private: boolean;
  htmlUrl: string;
  description: string | null;
  language: string | null;
  updatedAt: string | null;
};

export type GitHubAppClient = {
  getInstallUrl(options?: { state?: string }): Promise<string>;
  getInstallation(installationId: number): Promise<GitHubInstallationDetails>;
  listAppInstallations(): Promise<GitHubInstallationDetails[]>;
  listInstallationRepositories(
    installationId: number,
  ): Promise<GitHubAccessibleRepo[]>;
};

export class GitHubApiError extends Error {
  readonly status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status;
  }
}

type RawInstallationAccount = {
  id?: number;
  login?: string;
  slug?: string;
  name?: string;
  type?: string;
} | null;

type RawInstallation = {
  id: number;
  account?: RawInstallationAccount;
  repository_selection?: string;
  suspended_at?: string | null;
};

type RawRepository = {
  id: number;
  name: string;
  full_name: string;
  owner?: { login?: string } | null;
  default_branch?: string;
  private?: boolean;
  html_url?: string;
  description?: string | null;
  language?: string | null;
  updated_at?: string | null;
};

function mapInstallation(raw: RawInstallation): GitHubInstallationDetails {
  const account = raw.account;
  const accountLogin =
    account?.login ?? account?.slug ?? account?.name ?? "unknown";
  const accountType =
    account?.type === "User" ? "User" : "Organization";
  const repositorySelection =
    raw.repository_selection === "selected" ? "selected" : "all";

  return {
    installationId: raw.id,
    accountId: account?.id ?? 0,
    accountLogin,
    accountType,
    repositorySelection,
    suspendedAt: raw.suspended_at ?? null,
  };
}

function mapRepository(raw: RawRepository): GitHubAccessibleRepo {
  const owner =
    raw.owner?.login ?? raw.full_name.split("/")[0] ?? "unknown";

  return {
    id: raw.id,
    name: raw.name,
    fullName: raw.full_name,
    owner,
    defaultBranch: raw.default_branch?.trim() || "main",
    private: Boolean(raw.private),
    htmlUrl: raw.html_url ?? `https://github.com/${raw.full_name}`,
    description: raw.description ?? null,
    language: raw.language ?? null,
    updatedAt: raw.updated_at ?? null,
  };
}

function extractStatus(error: unknown): number {
  if (
    error &&
    typeof error === "object" &&
    "status" in error &&
    typeof (error as { status: unknown }).status === "number"
  ) {
    return (error as { status: number }).status;
  }
  return 502;
}

function toGitHubApiError(operation: string, error: unknown): GitHubApiError {
  if (error instanceof GitHubApiError) {
    return error;
  }

  const status = extractStatus(error);
  logGitHubEvent("github.api_error", { operation, status });

  if (status === 404) {
    return new GitHubApiError(
      "GitHub App installation was not found. It may have been uninstalled.",
      404,
    );
  }
  if (status === 401 || status === 403) {
    return new GitHubApiError(
      "GitHub App authentication failed or lacks permission.",
      status,
    );
  }
  if (status === 429) {
    return new GitHubApiError(
      "GitHub API rate limit reached. Retry in a moment.",
      429,
    );
  }

  return new GitHubApiError(
    "Could not communicate with GitHub. Retry in a moment.",
    status >= 500 ? 502 : status,
  );
}

export function createOctokitGitHubClient(
  config: GitHubAppConfig = getGitHubAppConfig(),
  timeoutMs = GITHUB_TIMEOUT_MS,
): GitHubAppClient {
  const app = new App({
    appId: config.appId,
    privateKey: config.privateKey,
  });

  return {
    async getInstallUrl(options = {}) {
      if (config.slug) {
        const url = new URL(
          `https://github.com/apps/${encodeURIComponent(config.slug)}/installations/new`,
        );
        if (options.state) {
          url.searchParams.set("state", options.state);
        }
        return url.toString();
      }

      try {
        return await app.getInstallationUrl(
          options.state ? { state: options.state } : undefined,
        );
      } catch (error) {
        throw toGitHubApiError("get_install_url", error);
      }
    },

    async getInstallation(installationId) {
      try {
        const response = await app.octokit.request(
          "GET /app/installations/{installation_id}",
          {
            installation_id: installationId,
            request: { signal: AbortSignal.timeout(timeoutMs) },
          },
        );
        return mapInstallation(response.data as RawInstallation);
      } catch (error) {
        throw toGitHubApiError("get_installation", error);
      }
    },

    async listAppInstallations() {
      try {
        const installations: GitHubInstallationDetails[] = [];
        for (let page = 1; page <= MAX_PAGINATION_PAGES; page += 1) {
          const response = await app.octokit.request("GET /app/installations", {
            per_page: 100,
            page,
            request: { signal: AbortSignal.timeout(timeoutMs) },
          });
          const rows = response.data as RawInstallation[];
          for (const row of rows) {
            installations.push(mapInstallation(row));
          }
          if (rows.length < 100) {
            break;
          }
        }
        return installations;
      } catch (error) {
        throw toGitHubApiError("list_app_installations", error);
      }
    },

    async listInstallationRepositories(installationId) {
      try {
        const installationOctokit =
          await app.getInstallationOctokit(installationId);
        const repositories: GitHubAccessibleRepo[] = [];

        for (let page = 1; page <= MAX_PAGINATION_PAGES; page += 1) {
          const response = await installationOctokit.request(
            "GET /installation/repositories",
            {
              per_page: 100,
              page,
              request: { signal: AbortSignal.timeout(timeoutMs) },
            },
          );
          const data = response.data as {
            repositories?: RawRepository[];
          };
          const rows = data.repositories ?? [];
          for (const row of rows) {
            repositories.push(mapRepository(row));
          }
          if (rows.length < 100) {
            break;
          }
        }

        return repositories;
      } catch (error) {
        throw toGitHubApiError("list_installation_repositories", error);
      }
    },
  };
}

export function getGitHubAppClient(): GitHubAppClient {
  return createOctokitGitHubClient(getGitHubAppConfig());
}
