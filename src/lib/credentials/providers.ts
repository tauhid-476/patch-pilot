import {
  CREDENTIAL_PROVIDERS,
  EMBEDDING_PROVIDERS,
  LLM_PROVIDERS,
  type CredentialProvider,
  type EmbeddingProvider,
  type LlmProvider,
} from "./types";

export {
  CREDENTIAL_PROVIDERS,
  CREDENTIAL_STATUSES,
  EMBEDDING_PROVIDERS,
  LLM_PROVIDERS,
  type CredentialProvider,
  type CredentialStatus,
  type EmbeddingProvider,
  type LlmProvider,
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

export type LlmModelOption = {
  id: string;
  label: string;
  note: string;
};

export const EMBEDDING_DIMENSIONS = 1536 as const;

export type EmbeddingModelSpec = {
  provider: EmbeddingProvider;
  providerLabel: string;
  model: string;
  dimensions: number;
  note: string;
};

export const EMBEDDING_MODELS_BY_PROVIDER: Record<
  EmbeddingProvider,
  EmbeddingModelSpec
> = {
  openai: {
    provider: "openai",
    providerLabel: "OpenAI",
    model: "text-embedding-3-small",
    dimensions: EMBEDDING_DIMENSIONS,
    note: "Pay-as-you-go · 1536d",
  },
  google: {
    provider: "google",
    providerLabel: "Google AI",
    model: "gemini-embedding-001",
    dimensions: EMBEDDING_DIMENSIONS,
    note: "Free tier available · 1536d",
  },
};

export const EMBEDDING_MODEL_SPEC = {
  provider: "OpenAI",
  model: "text-embedding-3-small",
  dimensions: EMBEDDING_DIMENSIONS,
} as const;

export const LLM_MODELS_BY_PROVIDER: Record<
  LlmProvider,
  readonly LlmModelOption[]
> = {
  openai: [
    { id: "gpt-4.1", label: "GPT-4.1", note: "Recommended · balanced" },
    { id: "gpt-4.1-mini", label: "GPT-4.1 Mini", note: "Fast · low cost" },
    { id: "gpt-4o", label: "GPT-4o", note: "General tool-calling" },
    { id: "o4-mini", label: "o4-mini", note: "Reasoning" },
  ],
  anthropic: [
    {
      id: "claude-sonnet-4-6",
      label: "Claude Sonnet 4.6",
      note: "Recommended · balanced",
    },
    {
      id: "claude-opus-4-6",
      label: "Claude Opus 4.6",
      note: "Deepest analysis",
    },
    {
      id: "claude-haiku-4-5",
      label: "Claude Haiku 4.5",
      note: "Fast · low cost",
    },
  ],
  google: [
    {
      id: "gemini-3.6-flash",
      label: "Gemini 3.6 Flash",
      note: "Recommended · fast",
    },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", note: "Deep reasoning" },
    {
      id: "gemini-2.5-flash",
      label: "Gemini 2.5 Flash",
      note: "Low-cost fallback",
    },
  ],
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

export function isLlmProvider(value: unknown): value is LlmProvider {
  return (
    typeof value === "string" &&
    (LLM_PROVIDERS as readonly string[]).includes(value)
  );
}

export function isEmbeddingProvider(
  value: unknown,
): value is EmbeddingProvider {
  return (
    typeof value === "string" &&
    (EMBEDDING_PROVIDERS as readonly string[]).includes(value)
  );
}

export function getEmbeddingSpec(
  provider: EmbeddingProvider,
): EmbeddingModelSpec {
  return EMBEDDING_MODELS_BY_PROVIDER[provider];
}

export function getDefaultEmbeddingModel(provider: EmbeddingProvider): string {
  return EMBEDDING_MODELS_BY_PROVIDER[provider].model;
}

export function isValidEmbeddingModelForProvider(
  provider: EmbeddingProvider,
  model: unknown,
): model is string {
  return (
    typeof model === "string" &&
    EMBEDDING_MODELS_BY_PROVIDER[provider].model === model
  );
}

export function credentialSlotForEmbeddingProvider(
  provider: EmbeddingProvider,
): CredentialProvider {
  return provider === "google" ? "google" : "embeddings";
}

export function getModelsForProvider(
  provider: LlmProvider,
): readonly LlmModelOption[] {
  return LLM_MODELS_BY_PROVIDER[provider];
}

export function getDefaultModelForProvider(provider: LlmProvider): string {
  return LLM_MODELS_BY_PROVIDER[provider][0]!.id;
}

export function isValidModelForProvider(
  provider: LlmProvider,
  model: unknown,
): model is string {
  return (
    typeof model === "string" &&
    LLM_MODELS_BY_PROVIDER[provider].some((entry) => entry.id === model)
  );
}

export function providerDefinition(provider: CredentialProvider) {
  return PROVIDER_CATALOG[provider];
}
