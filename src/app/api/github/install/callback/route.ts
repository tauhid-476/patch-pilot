import { NextResponse, type NextRequest } from "next/server";
import { getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import {
  INSTALL_PENDING_COOKIE,
  verifyPendingInstallCookie,
} from "@/lib/github/install-state";
import { logGitHubEvent } from "@/lib/github/log";
import { getRepoStore } from "@/lib/repos/repository";
import {
  InstallationAccessError,
  completeGitHubAppInstall,
  parsePositiveInt,
} from "@/lib/repos/service";
import { getServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

function redirectWithCleanup(request: NextRequest, query: string) {
  const response = NextResponse.redirect(
    new URL(`/dashboard/repos?${query}`, request.url),
  );
  response.cookies.delete(INSTALL_PENDING_COOKIE);
  return response;
}

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  const params = request.nextUrl.searchParams;
  const setupAction = params.get("setup_action");

  if (setupAction === "request") {
    return redirectWithCleanup(request, "install_status=requested");
  }

  const installationId = parsePositiveInt(params.get("installation_id"));
  if (!installationId) {
    return redirectWithCleanup(request, "install_error=invalid_installation");
  }

  if (!isGitHubAppConfigured()) {
    return redirectWithCleanup(request, "install_error=not_configured");
  }

  const pendingCookie = request.cookies.get(INSTALL_PENDING_COOKIE)?.value;
  const hasValidPendingCookie = verifyPendingInstallCookie(
    pendingCookie,
    session.user.id,
  );

  try {
    const result = await completeGitHubAppInstall(
      getRepoStore(),
      getGitHubAppClient(),
      {
        userId: session.user.id,
        installationId,
        setupAction,
        hasValidPendingCookie,
      },
    );

    if (result.status === "requested") {
      return redirectWithCleanup(request, "install_status=requested");
    }

    return redirectWithCleanup(
      request,
      `installation_id=${installationId}&install_status=connected`,
    );
  } catch (error) {
    if (error instanceof InstallationAccessError) {
      logGitHubEvent("github.install_callback_denied", {
        installationId,
      });
      return redirectWithCleanup(request, "install_error=access_denied");
    }

    logGitHubEvent("github.install_callback_failed", {
      installationId,
    });
    return redirectWithCleanup(request, "install_error=github_unreachable");
  }
}
