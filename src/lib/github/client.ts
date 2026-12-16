import { App } from "@octokit/app";
import {
  MAX_INDEX_FILES,
  MAX_INDEX_FILE_BYTES,
  computeSha256,
  isBinaryBuffer,
  normalizeRepoPath,
  shouldIgnoreFilePath,
} from "../indexing/filter";
import { isTimeoutError, withTimeout } from "@/lib/resilience";
import { logEvent } from "@/lib/logging";
import { getGitHubAppConfig, type GitHubAppConfig } from "./config";
import { logGitHubEvent } from "./log";

export const GITHUB_TIMEOUT_MS = 10_000;
const MAX_PAGINATION_PAGES = 20;
const BLOB_FETCH_CONCURRENCY = 8;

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

export type FetchRepositoryFilesParams = {
  installationId: number;
  owner: string;
  repo: string;
  branch: string;
  shouldIncludePath?: (path: string) => boolean;
  maxFiles?: number;
  maxFileBytes?: number;
};

export type FetchPullRequestDiffParams = {
  installationId: number;
  owner: string;
  repo: string;
  prNumber: number;
};

export type PullRequestReviewCommentInput = {
  path: string;
  line: number;
  startLine?: number;
  side?: "LEFT" | "RIGHT";
  startSide?: "LEFT" | "RIGHT";
  body: string;
};

export type CreatePullRequestReviewParams = {
  installationId: number;
  owner: string;
  repo: string;
  prNumber: number;
  commitId: string;
  body: string;
  event?: "COMMENT" | "APPROVE" | "REQUEST_CHANGES";
  comments?: readonly PullRequestReviewCommentInput[];
};

export type CreatePullRequestReviewResult = {
  reviewId: number;
  htmlUrl: string | null;
  commentsPosted: number;
};

export type GitHubRepoFile = {
  path: string;
  content: string;
  sha256: string;
  size: number;
};

export type GitHubRepoSnapshot = {
  commitSha: string | null;
  truncated: boolean;
  files: GitHubRepoFile[];
};

export type GitHubAppClient = {
  getInstallUrl(options?: { state?: string }): Promise<string>;
  getInstallation(installationId: number): Promise<GitHubInstallationDetails>;
  listAppInstallations(): Promise<GitHubInstallationDetails[]>;
  listInstallationRepositories(
    installationId: number,
  ): Promise<GitHubAccessibleRepo[]>;
  fetchRepositoryFiles(
    params: FetchRepositoryFilesParams,
  ): Promise<GitHubRepoSnapshot>;
  fetchPullRequestDiff(params: FetchPullRequestDiffParams): Promise<string>;
  createInstallationToken?(installationId: number): Promise<string>;
  createPullRequestReview?(
    params: CreatePullRequestReviewParams,
  ): Promise<CreatePullRequestReviewResult>;
};

export type GitHubErrorCode =
  | "timeout"
  | "auth"
  | "not_found"
  | "validation"
  | "rate_limit"
  | "upstream_error";

export class GitHubApiError extends Error {
  readonly status: number;
  readonly code: GitHubErrorCode;
  readonly operation: string | null;
  readonly timedOut: boolean;

  constructor(
    message: string,
    status = 502,
    options: { code?: GitHubErrorCode; operation?: string } = {},
  ) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status;
    this.code =
      options.code ??
      (status === 504
        ? "timeout"
        : status === 404
          ? "not_found"
          : status === 401 || status === 403
            ? "auth"
            : status === 422
              ? "validation"
              : status === 429
                ? "rate_limit"
                : "upstream_error");
    this.operation = options.operation ?? null;
    this.timedOut = this.code === "timeout";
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

  if (isTimeoutError(error)) {
    logGitHubEvent("github.api_error", {
      operation,
      status: 504,
      code: "timeout",
      timedOut: true,
    });
    return new GitHubApiError(
      "GitHub API request timed out. Retry in a moment.",
      504,
      { code: "timeout", operation },
    );
  }

  const status = extractStatus(error);
  const code: GitHubErrorCode =
    status === 404
      ? "not_found"
      : status === 401 || status === 403
        ? "auth"
        : status === 422
          ? "validation"
          : status === 429
            ? "rate_limit"
            : "upstream_error";

  logGitHubEvent("github.api_error", {
    operation,
    status,
    code,
    timedOut: false,
  });

  if (status === 404) {
    return new GitHubApiError(
      "GitHub App installation was not found. It may have been uninstalled.",
      404,
      { code, operation },
    );
  }
  if (status === 401 || status === 403) {
    return new GitHubApiError(
      "GitHub App authentication failed or lacks permission.",
      status,
      { code, operation },
    );
  }
  if (status === 422) {
    return new GitHubApiError(
      "GitHub rejected the pull request review payload (HTTP 422).",
      422,
      { code, operation },
    );
  }
  if (status === 429) {
    return new GitHubApiError(
      "GitHub API rate limit reached. Retry in a moment.",
      429,
      { code, operation },
    );
  }

  return new GitHubApiError(
    "Could not communicate with GitHub. Retry in a moment.",
    status >= 500 ? 502 : status,
    { code, operation },
  );
}

export function createOctokitGitHubClient(
  config: GitHubAppConfig = getGitHubAppConfig(),
  timeoutMs = GITHUB_TIMEOUT_MS,
): GitHubAppClient {
  const knownSecrets = [config.privateKey];
  const app = new App({
    appId: config.appId,
    privateKey: config.privateKey,
    log: {
      debug: () => {},
      info: () => {},
      warn: (message: string) => {
        logEvent("warn", "github.octokit_warn", { message }, knownSecrets);
      },
      error: (message: string) => {
        logEvent("error", "github.octokit_error", { message }, knownSecrets);
      },
    },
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
        return await withTimeout("github", "get_install_url", timeoutMs, () =>
          app.getInstallationUrl(
            options.state ? { state: options.state } : undefined,
          ),
        );
      } catch (error) {
        throw toGitHubApiError("get_install_url", error);
      }
    },

    async getInstallation(installationId) {
      try {
        const response = await withTimeout(
          "github",
          "get_installation",
          timeoutMs,
          (signal) =>
            app.octokit.request("GET /app/installations/{installation_id}", {
              installation_id: installationId,
              request: { signal },
            }),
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
          const response = await withTimeout(
            "github",
            "list_app_installations",
            timeoutMs,
            (signal) =>
              app.octokit.request("GET /app/installations", {
                per_page: 100,
                page,
                request: { signal },
              }),
          );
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
        const installationOctokit = await withTimeout(
          "github",
          "get_installation_octokit",
          timeoutMs,
          () => app.getInstallationOctokit(installationId),
        );
        const repositories: GitHubAccessibleRepo[] = [];

        for (let page = 1; page <= MAX_PAGINATION_PAGES; page += 1) {
          const response = await withTimeout(
            "github",
            "list_installation_repositories",
            timeoutMs,
            (signal) =>
              installationOctokit.request("GET /installation/repositories", {
                per_page: 100,
                page,
                request: { signal },
              }),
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

    async fetchRepositoryFiles(params) {
      const maxFiles = params.maxFiles ?? MAX_INDEX_FILES;
      const maxFileBytes = params.maxFileBytes ?? MAX_INDEX_FILE_BYTES;
      const includePath =
        params.shouldIncludePath ?? ((filePath: string) => !shouldIgnoreFilePath(filePath));

      try {
        const installationOctokit = await withTimeout(
          "github",
          "get_installation_octokit",
          timeoutMs,
          () => app.getInstallationOctokit(params.installationId),
        );

        let commitSha: string;
        let treeSha: string;
        try {
          const branchResponse = await withTimeout(
            "github",
            "fetch_branch",
            timeoutMs,
            (signal) =>
              installationOctokit.request(
                "GET /repos/{owner}/{repo}/branches/{branch}",
                {
                  owner: params.owner,
                  repo: params.repo,
                  branch: params.branch,
                  request: { signal },
                },
              ),
          );
          const branchData = branchResponse.data as {
            commit?: { sha?: string; commit?: { tree?: { sha?: string } } };
          };
          commitSha = branchData.commit?.sha ?? "";
          treeSha = branchData.commit?.commit?.tree?.sha ?? commitSha;
          if (!commitSha || !treeSha) {
            return { commitSha: null, truncated: false, files: [] };
          }
        } catch (error) {
          if (extractStatus(error) === 409) {
            return { commitSha: null, truncated: false, files: [] };
          }
          throw error;
        }

        const treeResponse = await withTimeout(
          "github",
          "fetch_git_tree",
          timeoutMs,
          (signal) =>
            installationOctokit.request(
              "GET /repos/{owner}/{repo}/git/trees/{tree_sha}",
              {
                owner: params.owner,
                repo: params.repo,
                tree_sha: treeSha,
                recursive: "1",
                request: { signal },
              },
            ),
        );
        const treeData = treeResponse.data as {
          truncated?: boolean;
          tree?: Array<{
            path?: string;
            type?: string;
            sha?: string;
            size?: number;
          }>;
        };

        const candidates = (treeData.tree ?? [])
          .filter((entry) => {
            if (entry.type !== "blob" || !entry.path || !entry.sha) {
              return false;
            }
            const size = entry.size ?? 0;
            if (size <= 0 || size > maxFileBytes) {
              return false;
            }
            return includePath(normalizeRepoPath(entry.path));
          })
          .map((entry) => ({
            path: normalizeRepoPath(entry.path!),
            sha: entry.sha!,
          }))
          .sort((a, b) => a.path.localeCompare(b.path))
          .slice(0, maxFiles);

        const files: Array<GitHubRepoFile | null> = new Array(
          candidates.length,
        ).fill(null);
        let cursor = 0;

        async function worker() {
          while (true) {
            const index = cursor;
            cursor += 1;
            if (index >= candidates.length) {
              return;
            }
            const candidate = candidates[index]!;
            const blobResponse = await withTimeout(
              "github",
              "fetch_git_blob",
              timeoutMs,
              (signal) =>
                installationOctokit.request(
                  "GET /repos/{owner}/{repo}/git/blobs/{file_sha}",
                  {
                    owner: params.owner,
                    repo: params.repo,
                    file_sha: candidate.sha,
                    request: { signal },
                  },
                ),
            );
            const blobData = blobResponse.data as {
              encoding?: string;
              content?: string;
            };
            if (!blobData.content) {
              continue;
            }
            const buffer =
              blobData.encoding === "base64"
                ? Buffer.from(blobData.content, "base64")
                : Buffer.from(blobData.content, "utf8");

            if (
              buffer.byteLength === 0 ||
              buffer.byteLength > maxFileBytes ||
              isBinaryBuffer(buffer)
            ) {
              continue;
            }

            const content = buffer.toString("utf8");
            files[index] = {
              path: candidate.path,
              content,
              sha256: computeSha256(buffer),
              size: buffer.byteLength,
            };
          }
        }

        const workerCount = Math.min(BLOB_FETCH_CONCURRENCY, candidates.length);
        await Promise.all(Array.from({ length: workerCount }, () => worker()));

        return {
          commitSha,
          truncated: Boolean(treeData.truncated),
          files: files.filter((file): file is GitHubRepoFile => file !== null),
        };
      } catch (error) {
        throw toGitHubApiError("fetch_repository_files", error);
      }
    },

    async fetchPullRequestDiff(params) {
      try {
        const installationOctokit = await withTimeout(
          "github",
          "get_installation_octokit",
          timeoutMs,
          () => app.getInstallationOctokit(params.installationId),
        );
        const response = await withTimeout(
          "github",
          "fetch_pull_request_diff",
          timeoutMs,
          (signal) =>
            installationOctokit.request(
              "GET /repos/{owner}/{repo}/pulls/{pull_number}",
              {
                owner: params.owner,
                repo: params.repo,
                pull_number: params.prNumber,
                headers: {
                  accept: "application/vnd.github.v3.diff",
                },
                request: { signal },
              },
            ),
        );

        return typeof response.data === "string" ? response.data : "";
      } catch (error) {
        throw toGitHubApiError("fetch_pull_request_diff", error);
      }
    },

    async createInstallationToken(installationId) {
      try {
        const response = await withTimeout(
          "github",
          "create_installation_token",
          timeoutMs,
          (signal) =>
            app.octokit.request(
              "POST /app/installations/{installation_id}/access_tokens",
              {
                installation_id: installationId,
                request: { signal },
              },
            ),
        );
        const token = (response.data as { token?: string } | null)?.token;
        if (!token) {
          throw new GitHubApiError(
            "GitHub did not return an installation access token.",
            502,
            { code: "upstream_error", operation: "create_installation_token" },
          );
        }
        return token;
      } catch (error) {
        throw toGitHubApiError("create_installation_token", error);
      }
    },

    async createPullRequestReview(params) {
      try {
        const installationOctokit = await withTimeout(
          "github",
          "get_installation_octokit",
          timeoutMs,
          () => app.getInstallationOctokit(params.installationId),
        );

        const formattedComments = (params.comments ?? []).map((comment) => ({
          path: comment.path,
          line: comment.line,
          side: comment.side ?? ("RIGHT" as const),
          ...(comment.startLine !== undefined && comment.startLine < comment.line
            ? {
                start_line: comment.startLine,
                start_side: comment.startSide ?? comment.side ?? ("RIGHT" as const),
              }
            : {}),
          body: comment.body,
        }));

        const response = await withTimeout(
          "github",
          "create_pull_request_review",
          timeoutMs,
          (signal) =>
            installationOctokit.request(
              "POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
              {
                owner: params.owner,
                repo: params.repo,
                pull_number: params.prNumber,
                commit_id: params.commitId,
                body: params.body,
                event: params.event ?? "COMMENT",
                ...(formattedComments.length > 0
                  ? { comments: formattedComments }
                  : {}),
                request: { signal },
              },
            ),
        );

        const data = response.data as {
          id?: number;
          html_url?: string;
        } | null;

        return {
          reviewId: typeof data?.id === "number" ? data.id : 0,
          htmlUrl: typeof data?.html_url === "string" ? data.html_url : null,
          commentsPosted: formattedComments.length,
        };
      } catch (error) {
        throw toGitHubApiError("create_pull_request_review", error);
      }
    },
  };
}

export function getGitHubAppClient(): GitHubAppClient {
  return createOctokitGitHubClient(getGitHubAppConfig());
}
