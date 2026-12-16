import type { AiPreferencesRepository } from "./preferences-repository";
import {
  getDefaultModelForProvider,
  isLlmProvider,
  isValidModelForProvider,
  type LlmProvider,
} from "./providers";
import type { CredentialRepository } from "./repository";
import {
  CredentialValidationError,
  resolveProviderCredential,
  type MasterKeyOptions,
  type ResolvedCredential,
} from "./service";

export type PublicAiPreferences = {
  llmProvider: LlmProvider;
  llmModel: string;
  updatedAt: string | null;
};

export type ResolvedLlmConfig = ResolvedCredential & {
  llmProvider: LlmProvider;
  llmModel: string;
};

export function defaultAiPreferences(): PublicAiPreferences {
  return {
    llmProvider: "openai",
    llmModel: getDefaultModelForProvider("openai"),
    updatedAt: null,
  };
}

export async function getAiPreferences(
  repo: AiPreferencesRepository,
  userId: string,
): Promise<PublicAiPreferences> {
  const record = await repo.find(userId);
  if (!record) {
    return defaultAiPreferences();
  }

  const provider = isLlmProvider(record.llmProvider)
    ? record.llmProvider
    : "openai";
  const model = isValidModelForProvider(provider, record.llmModel)
    ? record.llmModel
    : getDefaultModelForProvider(provider);

  return {
    llmProvider: provider,
    llmModel: model,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export async function saveAiPreferences(
  repo: AiPreferencesRepository,
  userId: string,
  input: { llmProvider: unknown; llmModel: unknown },
): Promise<PublicAiPreferences> {
  if (!isLlmProvider(input.llmProvider)) {
    throw new CredentialValidationError("Unsupported AI provider.");
  }

  const resolvedModel =
    input.llmModel === undefined || input.llmModel === null
      ? getDefaultModelForProvider(input.llmProvider)
      : input.llmModel;

  if (!isValidModelForProvider(input.llmProvider, resolvedModel)) {
    throw new CredentialValidationError(
      `Unsupported model for ${input.llmProvider}.`,
    );
  }

  const stored = await repo.upsert(userId, {
    llmProvider: input.llmProvider,
    llmModel: resolvedModel,
  });

  return {
    llmProvider: stored.llmProvider,
    llmModel: stored.llmModel,
    updatedAt: stored.updatedAt.toISOString(),
  };
}

/**
 * Resolves the active LLM provider, model, and decrypted key for server-side
 * AI review and verification runs.
 */
export async function resolveActiveLlmConfig(
  credRepo: CredentialRepository,
  prefRepo: AiPreferencesRepository,
  userId: string,
  options: MasterKeyOptions & {
    env?: Record<string, string | undefined>;
    allowPlatformFallback?: boolean;
  } = {},
): Promise<ResolvedLlmConfig> {
  const prefs = await getAiPreferences(prefRepo, userId);
  const resolved = await resolveProviderCredential(
    credRepo,
    userId,
    prefs.llmProvider,
    options,
  );

  return {
    ...resolved,
    llmProvider: prefs.llmProvider,
    llmModel: prefs.llmModel,
  };
}
