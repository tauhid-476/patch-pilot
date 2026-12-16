import {
  CREDENTIAL_PROVIDERS,
  type CredentialProvider,
} from "./types";

export {
  CREDENTIAL_PROVIDERS,
  CREDENTIAL_STATUSES,
  type CredentialProvider,
  type CredentialStatus,
} from "./types";

export type ProviderDefinition = {
  id: CredentialProvider;
  label: string;
  description: string;
  keyLabel: string;
  placeholder: string;
  /** Platform-wide fallback used by Demo Mode when the user has no key. */
  platformEnvKey: string;
};

export const PROVIDER_CATALOG: Record<CredentialProvider, ProviderDefinition> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    description: "GPT models used by the PR review agent.",
    keyLabel: "OpenAI API key",
    placeholder: "sk-proj-…",
    platformEnvKey: "PLATFORM_OPENAI_API_KEY",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    description: "Claude models as an alternative review agent.",
    keyLabel: "Anthropic API key",
    placeholder: "sk-ant-…",
    platformEnvKey: "PLATFORM_ANTHROPIC_API_KEY",
  },
  google: {
    id: "google",
    label: "Google AI",
    description: "Gemini models through the Generative Language API.",
    keyLabel: "Google AI API key",
    placeholder: "AIza…",
    platformEnvKey: "PLATFORM_GOOGLE_API_KEY",
  },
  embeddings: {
    id: "embeddings",
    label: "Embeddings",
    description: "Used to embed AST chunks for hybrid retrieval.",
    keyLabel: "Embeddings API key",
    placeholder: "sk-…",
    platformEnvKey: "PLATFORM_EMBEDDINGS_API_KEY",
  },
  e2b: {
    id: "e2b",
    label: "E2B",
    description: "Firecracker sandboxes that verify every proposed fix.",
    keyLabel: "E2B API key",
    placeholder: "e2b_…",
    platformEnvKey: "PLATFORM_E2B_API_KEY",
  },
};

export function isCredentialProvider(
  value: unknown,
): value is CredentialProvider {
  return (
    typeof value === "string" &&
    (CREDENTIAL_PROVIDERS as readonly string[]).includes(value)
  );
}

export function providerDefinition(provider: CredentialProvider) {
  return PROVIDER_CATALOG[provider];
}
