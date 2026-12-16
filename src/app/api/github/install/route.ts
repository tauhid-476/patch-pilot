import { NextResponse, type NextRequest } from "next/server";
import { getGitHubAppClient } from "@/lib/github/client";
import { isGitHubAppConfigured } from "@/lib/github/config";
import {
  INSTALL_PENDING_COOKIE,
  INSTALL_PENDING_TTL_MS,
} from "@/lib/github/install-state";
import { logGitHubEvent } from "@/lib/github/log";
import { startGitHubAppInstall } from "@/lib/repos/service";
import { getServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

function redirectToRepos(request: NextRequest, query: string) {
  return NextResponse.redirect(
    new URL(`/dashboard/repos?${query}`, request.url),
  );
}

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  if (!isGitHubAppConfigured()) {
    return redirectToRepos(request, "install_error=not_configured");
  }

  try {
    const { installUrl, pendingCookie } = await startGitHubAppInstall(
      session.user.id,
      getGitHubAppClient(),
    );

    const response = NextResponse.redirect(installUrl);
    if (pendingCookie) {
      response.cookies.set(INSTALL_PENDING_COOKIE, pendingCookie, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: Math.floor(INSTALL_PENDING_TTL_MS / 1000),
        secure: process.env.NODE_ENV === "production",
      });
    }
    return response;
  } catch {
    logGitHubEvent("github.install_start_failed");
    return redirectToRepos(request, "install_error=github_unreachable");
  }
}
