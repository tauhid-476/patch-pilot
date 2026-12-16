import { describe, expect, it } from "vitest";
import { formatSandboxOutput, redactSecrets } from "./redact";

describe("redactSecrets", () => {
  it("redacts explicit known secrets and common token patterns", () => {
    const raw = [
      "Using key e2b_live_secret_1234567890",
      "Cloning https://x-access-token:ghs_0123456789abcdefABCDEF@github.com/octocat/repo.git",
      "Auth header Bearer eyJhbGciOiJIUzI1NiJ9.payload_signature_token",
      "OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      "GOOGLE=AIzaSyA1234567890abcdefghijk",
      "DB=postgres://neondb_owner:superSecretPass123@ep-cool-rain.us-east-2.aws.neon.tech/neondb",
      "Custom=my-super-secret-value",
    ].join("\n");

    const clean = redactSecrets(raw, ["my-super-secret-value"]);

    expect(clean).not.toContain("e2b_live_secret_1234567890");
    expect(clean).not.toContain("ghs_0123456789abcdefABCDEF");
    expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(clean).not.toContain("sk-proj-abcdefghijklmnopqrstuvwxyz123456");
    expect(clean).not.toContain("AIzaSyA1234567890abcdefghijk");
    expect(clean).not.toContain("superSecretPass123");
    expect(clean).not.toContain("my-super-secret-value");
    expect(clean).toContain("https://[REDACTED]@github.com/octocat/repo.git");
    expect(clean).toContain("postgres://[REDACTED]@ep-cool-rain.us-east-2.aws.neon.tech/neondb");
    expect(clean).toContain("Bearer [REDACTED]");
  });

  it("formats combined stdout/stderr and truncates oversized logs", () => {
    const longOut = "A".repeat(500);
    const formatted = formatSandboxOutput(longOut, "boom ghs_secret1234567890", {
      maxChars: 220,
    });

    expect(formatted).toContain("...[truncated ");
    expect(formatted).toContain("[stderr]");
    expect(formatted).not.toContain("ghs_secret1234567890");
  });
});
