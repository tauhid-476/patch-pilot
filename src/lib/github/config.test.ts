import { describe, expect, it } from "vitest";
import {
  GitHubAppNotConfiguredError,
  getGitHubAppConfig,
  getGitHubWebhookSecret,
  isGitHubAppConfigured,
  isGitHubWebhookConfigured,
  normalizePrivateKey,
} from "./config";

describe("github app config", () => {
  it("detects when GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY are set", () => {
    expect(isGitHubAppConfigured({})).toBe(false);
    expect(isGitHubAppConfigured({ GITHUB_APP_ID: "123" })).toBe(false);
    expect(
      isGitHubAppConfigured({
        GITHUB_APP_ID: "123",
        GITHUB_APP_PRIVATE_KEY: "pem",
      }),
    ).toBe(true);
  });

  it("normalizes literal \\n sequences in PEM keys", () => {
    const raw =
      "  -----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----  ";
    expect(normalizePrivateKey(raw)).toBe(
      "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----",
    );
  });

  it("returns normalized config including optional slug", () => {
    const config = getGitHubAppConfig({
      GITHUB_APP_ID: " 98765 ",
      GITHUB_APP_PRIVATE_KEY: "line1\\nline2",
      GITHUB_APP_SLUG: " patch-pilot ",
    });

    expect(config).toEqual({
      appId: "98765",
      privateKey: "line1\nline2",
      slug: "patch-pilot",
    });
  });

  it("throws GitHubAppNotConfiguredError when credentials are missing", () => {
    expect(() => getGitHubAppConfig({})).toThrow(GitHubAppNotConfiguredError);
  });

  it("reads and validates GITHUB_APP_WEBHOOK_SECRET", () => {
    expect(isGitHubWebhookConfigured({})).toBe(false);
    expect(getGitHubWebhookSecret({ GITHUB_APP_WEBHOOK_SECRET: "  " })).toBeNull();
    expect(
      isGitHubWebhookConfigured({ GITHUB_APP_WEBHOOK_SECRET: " whsec_123 " }),
    ).toBe(true);
    expect(
      getGitHubWebhookSecret({ GITHUB_APP_WEBHOOK_SECRET: " whsec_123 " }),
    ).toBe("whsec_123");
  });
});
