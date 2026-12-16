import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CredentialVault } from "./credential-vault";

describe("CredentialVault", () => {
  it("renders the 3 capability blocks with active model summary and readiness count", () => {
    const html = renderToStaticMarkup(
      <CredentialVault
        initialCredentials={[
          {
            provider: "openai",
            status: "valid",
            maskedKey: "••••••••1234",
            lastValidatedAt: "2026-04-01T12:00:00.000Z",
            updatedAt: "2026-04-01T12:00:00.000Z",
          },
        ]}
        initialPreferences={{
          llmProvider: "openai",
          llmModel: "gpt-4.1",
          embeddingProvider: "openai",
          embeddingModel: "text-embedding-3-small",
          updatedAt: "2026-04-01T12:00:00.000Z",
        }}
        vaultConfigured={true}
      />,
    );

    expect(html).toContain("01 · AI Review &amp; Fix Agent");
    expect(html).toContain("02 · Codebase Retrieval");
    expect(html).toContain("03 · Verification Runtime");
    expect(html).toContain("1/3 ready");
    expect(html).toContain("OpenAI · gpt-4.1");
    expect(html).toContain("OpenAI · text-embedding-3-small · 1536d");
    expect(html).toContain("gemini-embedding-001");
    expect(html).toContain("Reuse OpenAI key");
    expect(html).toContain("••••••••1234");
    expect(html).toContain('data-slot="select-trigger"');
    expect(html).toContain("GPT-4.1 — Recommended · balanced");
    expect(html).toContain("viewBox=\"0 0 611 611\"");
    expect(html).toContain("viewBox=\"0 0 256 257\"");
    expect(html).toContain("viewBox=\"0 0 296 298\"");
  });

  it("renders Google embedding readiness and lock warning when repos use another provider", () => {
    const html = renderToStaticMarkup(
      <CredentialVault
        initialCredentials={[
          {
            provider: "google",
            status: "valid",
            maskedKey: "••••••••9876",
            lastValidatedAt: "2026-04-01T12:00:00.000Z",
            updatedAt: "2026-04-01T12:00:00.000Z",
          },
        ]}
        initialPreferences={{
          llmProvider: "google",
          llmModel: "gemini-3.6-flash",
          embeddingProvider: "google",
          embeddingModel: "gemini-embedding-001",
          updatedAt: null,
        }}
        initialLockedRepos={[
          {
            id: "repo-1",
            fullName: "octocat/patch-pilot",
            embeddingProvider: "google",
            embeddingModel: "gemini-embedding-001",
          },
        ]}
        vaultConfigured={true}
      />,
    );

    expect(html).toContain("Google AI · gemini-embedding-001 · 1536d");
    expect(html).toContain("2/3 ready");
  });

  it("renders vault-not-configured alert when master key is missing", () => {
    const html = renderToStaticMarkup(
      <CredentialVault
        initialCredentials={[]}
        initialPreferences={{
          llmProvider: "anthropic",
          llmModel: "claude-sonnet-4-6",
          embeddingProvider: "openai",
          embeddingModel: "text-embedding-3-small",
          updatedAt: null,
        }}
        vaultConfigured={false}
      />,
    );

    expect(html).toContain("Credential storage is disabled.");
    expect(html).toContain("0/3 ready");
    expect(html).toContain("Anthropic · claude-sonnet-4-6");
  });
});
