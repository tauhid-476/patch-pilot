"use client";

import { useState } from "react";
import { AlertCircle, ArrowRight, LoaderCircle } from "lucide-react";
import { GitHubIcon } from "@/components/brand/blueprint";
import { authClient } from "@/lib/auth-client";

type LoginFormProps = {
  databaseConfigured: boolean;
  githubConfigured: boolean;
};

export function LoginForm({
  databaseConfigured,
  githubConfigured,
}: LoginFormProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isConfigured = databaseConfigured && githubConfigured;

  async function handleGitHubSignIn() {
    if (isLoading) return;

    if (!isConfigured) {
      const missing = [
        !databaseConfigured && "DATABASE_URL",
        !githubConfigured && "GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET",
      ]
        .filter(Boolean)
        .join(", ");
      setErrorMessage(
        `GitHub OAuth requires ${missing} in your environment before signing in.`,
      );
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const { error } = await authClient.signIn.social({
        provider: "github",
        callbackURL: "/dashboard",
      });

      if (error) {
        setErrorMessage(
          error.message || "Unable to initiate GitHub sign-in. Please retry.",
        );
        setIsLoading(false);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to initiate GitHub sign-in. Please retry.",
      );
      setIsLoading(false);
    }
  }

  return (
    <div className="mt-8">
      <button
        type="button"
        onClick={handleGitHubSignIn}
        disabled={isLoading}
        className="btn-hex group flex h-12 w-full items-center justify-between gap-3 bg-signal-400 px-7 text-sm font-semibold text-ink-950 transition-colors hover:bg-signal-500 disabled:cursor-wait disabled:opacity-80"
      >
        <span className="flex items-center gap-3">
          {isLoading ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <GitHubIcon className="size-4" />
          )}
          {isLoading ? "Connecting to GitHub…" : "Continue with GitHub"}
        </span>
        <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
      </button>

      {errorMessage ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 border border-coral/35 bg-coral/10 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-coral"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <p className="mt-4 text-center text-xs leading-relaxed text-ink-400">
        No password to remember. Access follows the repositories you install
        the GitHub App on.
      </p>
    </div>
  );
}
