import type { Metadata } from "next";
import { cookies } from "next/headers";
import {
  ReposManager,
  type InstallBanner,
} from "@/components/repos/repos-manager";
import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { getAiPreferences } from "@/lib/credentials/preferences-service";
import type { EmbeddingProvider } from "@/lib/credentials/providers";
import { getCredentialRepository } from "@/lib/credentials/repository";
import { listCredentials } from "@/lib/credentials/service";
import { GitHubApiError, getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import {
  INSTALL_PENDING_COOKIE,
  verifyPendingInstallCookie,
} from "@/lib/github/install-state";
import { logGitHubEvent } from "@/lib/github/log";
import { getChunkStore } from "@/lib/indexing/repository";
import {
  getRepositoryChunks,
  type RepoChunksResponse,
} from "@/lib/indexing/service";
import { getRepoStore } from "@/lib/repos/repository";
import {
  InstallationAccessError,
  completeGitHubAppInstall,
  listAccessibleRepositories,
  listConnectedRepositories,
  listUserInstallations,
  parsePositiveInt,
  type AccessibleRepository,
  type PublicInstallation,
  type PublicRepository,
} from "@/lib/repos/service";
import { requireServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Repositories",
  description:
    "Connect GitHub repositories through the PatchPilot GitHub App.",
};

type SearchParams = Record<string, string | string[] | undefined>;

function readParam(params: SearchParams, key: string): string | null {
  const value = params[key];
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0] ?? null;
  return null;
}

function buildInstallBanner(
  installStatus: string | null,
  installError: string | null,
): InstallBanner | null {
  if (installStatus === "connected") {
    return {
      kind: "success",
      title: "GitHub App installed",
      message:
        "Select a repository below to connect it to your PatchPilot workspace.",
    };
  }
  if (installStatus === "requested") {
    return {
      kind: "info",
      title: "Approval pending",
      message:
        "Your GitHub organization administrator must approve the GitHub App installation before repositories become available.",
    };
  }

  switch (installError) {
    case "not_configured":
      return {
        kind: "error",
        title: "GitHub App not configured",
        message:
          "Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY on the server, then try again.",
      };
    case "invalid_installation":
      return {
        kind: "error",
        title: "Invalid installation callback",
        message:
          "GitHub did not return a valid installation ID. Restart the install flow from PatchPilot.",
      };
    case "access_denied":
      return {
        kind: "error",
        title: "Installation verification failed",
        message:
          "Could not verify ownership of that GitHub App installation for your account.",
      };
    case "github_unreachable":
      return {
        kind: "error",
        title: "GitHub request failed",
        message:
          "Could not complete the GitHub App installation check. Retry in a moment.",
      };
    default:
      return null;
  }
}

export default async function ReposPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const session = await requireServerSession();
  const params = await searchParams;

  const githubAppConfigured = isGitHubAppConfigured();
  const installStatus = readParam(params, "install_status");
  const installError = readParam(params, "install_error");
  const setupAction = readParam(params, "setup_action");
  const queryInstallationId = parsePositiveInt(
    readParam(params, "installation_id"),
  );

  let installBanner = buildInstallBanner(installStatus, installError);
  let repositories: PublicRepository[] = [];
  let installations: PublicInstallation[] = [];
  let activeWorkspaceEmbeddingProvider: EmbeddingProvider = "openai";
  let hasE2bCredential = false;
  let loadError: string | null = null;

  const store = getRepoStore();

  // Support deployers who point the GitHub App Setup URL directly at /dashboard/repos.
  if (
    githubAppConfigured &&
    queryInstallationId &&
    !installStatus &&
    !installError
  ) {
    try {
      const cookieStore = await cookies();
      const pendingCookie = cookieStore.get(INSTALL_PENDING_COOKIE)?.value;
      const hasValidPendingCookie = verifyPendingInstallCookie(
        pendingCookie,
        session.user.id,
      );

      const result = await completeGitHubAppInstall(
        store,
        getGitHubAppClient(),
        {
          userId: session.user.id,
          installationId: queryInstallationId,
          setupAction,
          hasValidPendingCookie,
        },
      );
      installBanner = buildInstallBanner(result.status, null);
    } catch (error) {
      if (error instanceof InstallationAccessError) {
        installBanner = buildInstallBanner(null, "access_denied");
      } else {
        logGitHubEvent("github.repos_page_install_failed", {
          installationId: queryInstallationId,
        });
        installBanner = buildInstallBanner(null, "github_unreachable");
      }
    }
  } else if (setupAction === "request" && !installStatus && !installError) {
    installBanner = buildInstallBanner("requested", null);
  }

  try {
    const [repoList, installationResult, preferences, credentials] =
      await Promise.all([
        listConnectedRepositories(store, session.user.id),
        listUserInstallations(store, session.user.id),
        getAiPreferences(getAiPreferencesRepository(), session.user.id),
        listCredentials(getCredentialRepository(), session.user.id).catch(
          () => [],
        ),
      ]);
    repositories = repoList;
    installations = installationResult.installations;
    activeWorkspaceEmbeddingProvider = preferences.embeddingProvider;
    hasE2bCredential = credentials.some((cred) => cred.provider === "e2b");
  } catch {
    logGitHubEvent("repos.page_load_failed");
    loadError =
      "Connected repositories could not be loaded. Check your database connection and retry.";
  }

  const activeInstallationId =
    installations.find((item) => item.installationId === queryInstallationId)
      ?.installationId ??
    installations[0]?.installationId ??
    null;

  let initialAccessibleRepos: AccessibleRepository[] = [];
  let initialAccessibleError: string | null = null;

  if (githubAppConfigured && activeInstallationId && !loadError) {
    try {
      const result = await listAccessibleRepositories(
        store,
        getGitHubAppClient(),
        session.user.id,
        activeInstallationId,
      );
      initialAccessibleRepos = result.repositories;
    } catch (error) {
      logGitHubEvent("github.repos_page_accessible_failed", {
        installationId: activeInstallationId,
      });
      initialAccessibleError =
        error instanceof GitHubApiError ||
        error instanceof InstallationAccessError
          ? error.message
          : "Could not load accessible repositories from GitHub.";
    }
  }

  const initialBrowserRepo =
    repositories.find((repo) => repo.chunkCount > 0) ?? repositories[0] ?? null;

  let initialChunks: RepoChunksResponse | null = null;
  if (initialBrowserRepo && !loadError) {
    try {
      initialChunks = await getRepositoryChunks(
        {
          repoStore: store,
          chunkStore: getChunkStore(),
        },
        {
          userId: session.user.id,
          repoId: initialBrowserRepo.id,
          limit: 30,
          offset: 0,
        },
      );
    } catch {
      logGitHubEvent("repos.page_chunks_failed", {
        repoId: initialBrowserRepo.id,
      });
    }
  }

  return (
    <ReposManager
      initialRepositories={repositories}
      initialInstallations={installations}
      initialInstallationId={activeInstallationId}
      initialAccessibleRepos={initialAccessibleRepos}
      initialAccessibleError={initialAccessibleError}
      initialChunks={initialChunks}
      activeWorkspaceEmbeddingProvider={activeWorkspaceEmbeddingProvider}
      hasE2bCredential={hasE2bCredential}
      githubAppConfigured={githubAppConfigured}
      loadError={loadError}
      installBanner={installBanner}
    />
  );
}
