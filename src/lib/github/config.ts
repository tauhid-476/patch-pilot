export type GitHubAppConfig = {
  appId: string;
  privateKey: string;
  slug?: string;
};

export class GitHubAppNotConfiguredError extends Error {
  constructor(
    message = "GitHub App is not configured on this server. Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY.",
  ) {
    super(message);
    this.name = "GitHubAppNotConfiguredError";
  }
}

/**
 * Converts single-line env PEM strings (with literal `\n` escapes) into
 * standard multiline PEM format for `@octokit/app`.
 */
export function normalizePrivateKey(raw: string): string {
  return raw.trim().replace(/\\n/g, "\n");
}

export function isGitHubAppConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const appId = env.GITHUB_APP_ID?.trim();
  const privateKey = env.GITHUB_APP_PRIVATE_KEY?.trim();
  return Boolean(appId && privateKey);
}

export function getGitHubAppConfig(
  env: Record<string, string | undefined> = process.env,
): GitHubAppConfig {
  const appId = env.GITHUB_APP_ID?.trim();
  const rawPrivateKey = env.GITHUB_APP_PRIVATE_KEY;

  if (!appId || !rawPrivateKey?.trim()) {
    throw new GitHubAppNotConfiguredError();
  }

  const slug = env.GITHUB_APP_SLUG?.trim() || undefined;

  return {
    appId,
    privateKey: normalizePrivateKey(rawPrivateKey),
    slug,
  };
}

export function getGitHubWebhookSecret(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const secret = env.GITHUB_APP_WEBHOOK_SECRET?.trim();
  return secret ? secret : null;
}

export function isGitHubWebhookConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(getGitHubWebhookSecret(env));
}
