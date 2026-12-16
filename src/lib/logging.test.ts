import { afterEach, describe, expect, it, vi } from "vitest";
import { logEvent } from "./logging";

describe("logEvent", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("emits consistent JSON structure and strips keys, tokens, and Neon connection strings", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const neonUrl =
      "postgresql://neondb_owner:npg_superSecretPass99@ep-calm-pine-12345-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
    vi.stubEnv("DATABASE_URL", neonUrl);

    const err = new Error(
      `Failed connecting to ${neonUrl} with Bearer eyJhbGciOiJIUzI1NiJ9.secret_payload_12345`,
    );

    logEvent(
      "error",
      "pipeline.failure",
      {
        operation: "verify_fix",
        apiKey: "sk-proj-rawApiKeyShouldBeRedacted123",
        token: "ghs_rawTokenShouldBeRedacted12345",
        details: `Used e2b_live_secret_987654321 and ${neonUrl}`,
        err,
        count: 3,
      },
      ["custom-explicit-secret-val"],
    );

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const rawLine = String(errorSpy.mock.calls[0]?.[0]);
    const parsed = JSON.parse(rawLine) as Record<string, unknown>;

    expect(parsed.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(parsed.level).toBe("error");
    expect(parsed.event).toBe("pipeline.failure");
    expect(parsed.operation).toBe("verify_fix");
    expect(parsed.count).toBe(3);
    expect(parsed.apiKey).toBe("[REDACTED]");
    expect(parsed.token).toBe("[REDACTED]");

    expect(rawLine).not.toContain("npg_superSecretPass99");
    expect(rawLine).not.toContain("sk-proj-rawApiKeyShouldBeRedacted123");
    expect(rawLine).not.toContain("ghs_rawTokenShouldBeRedacted12345");
    expect(rawLine).not.toContain("e2b_live_secret_987654321");
    expect(rawLine).not.toContain("eyJhbGciOiJIUzI1NiJ9.secret_payload_12345");
  });
});
