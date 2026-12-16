import type { RepoStore } from "@/lib/repos/repository";
import type { AiPreferencesRepository } from "./preferences-repository";
import {
  credentialSlotForEmbeddingProvider,
  getDefaultEmbeddingModel,
  getDefaultModelForProvider,
  getEmbeddingSpec,
  isEmbeddingProvider,
  isLlmProvider,
  isValidEmbeddingModelForProvider,
  isValidModelForProvider,
  LLM_PROVIDERS,
  type EmbeddingProvider,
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
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string;
  updatedAt: string | null;
};

export type ResolvedLlmConfig = ResolvedCredential & {
  llmProvider: LlmProvider;
  llmModel: string;
};

export type ResolvedEmbeddingConfig = ResolvedCredential & {
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string;
};

export type ConflictingEmbeddingRepo = {
  id: string;
  fullName: string;
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string | null;
};

export class EmbeddingProviderSwitchError extends Error {
  readonly conflictingRepos: ConflictingEmbeddingRepo[];

  constructor(
    message: string,
    conflictingRepos: ConflictingEmbeddingRepo[],
  ) {
    super(message);
    this.name = "EmbeddingProviderSwitchError";
    this.conflictingRepos = conflictingRepos;
  }
}

export function defaultAiPreferences(): PublicAiPreferences {
  return {
    llmProvider: "openai",
    llmModel: getDefaultModelForProvider("openai"),
    embeddingProvider: "openai",
    embeddingModel: getDefaultEmbeddingModel("openai"),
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

  const embeddingProvider = isEmbeddingProvider(record.embeddingProvider)
    ? record.embeddingProvider
    : "openai";
  const embeddingModel = isValidEmbeddingModelForProvider(
    embeddingProvider,
    record.embeddingModel,
  )
    ? record.embeddingModel
    : getDefaultEmbeddingModel(embeddingProvider);

  return {
    llmProvider: provider,
    llmModel: model,
    embeddingProvider,
    embeddingModel,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export async function saveAiPreferences(
  repo: AiPreferencesRepository,
  userId: string,
  input: {
    llmProvider?: unknown;
    llmModel?: unknown;
    embeddingProvider?: unknown;
    embeddingModel?: unknown;
  },
  options: { repoStore?: Pick<RepoStore, "listRepositories"> } = {},
): Promise<PublicAiPreferences> {
  const current = await getAiPreferences(repo, userId);

  let nextLlmProvider: LlmProvider = current.llmProvider;
  let nextLlmModel: string = current.llmModel;

  if (input.llmProvider !== undefined) {
    if (!isLlmProvider(input.llmProvider)) {
      throw new CredentialValidationError("Unsupported AI provider.");
    }
    nextLlmProvider = input.llmProvider;
    const resolvedModel =
      input.llmModel === undefined || input.llmModel === null
        ? getDefaultModelForProvider(nextLlmProvider)
        : input.llmModel;
    if (!isValidModelForProvider(nextLlmProvider, resolvedModel)) {
      throw new CredentialValidationError(
        `Unsupported model for ${nextLlmProvider}.`,
      );
    }
    nextLlmModel = resolvedModel;
  } else if (input.llmModel !== undefined && input.llmModel !== null) {
    if (!isValidModelForProvider(nextLlmProvider, input.llmModel)) {
      throw new CredentialValidationError(
        `Unsupported model for ${nextLlmProvider}.`,
      );
    }
    nextLlmModel = input.llmModel;
  }

  let nextEmbeddingProvider: EmbeddingProvider = current.embeddingProvider;
  let nextEmbeddingModel: string = current.embeddingModel;

  if (input.embeddingProvider !== undefined) {
    if (!isEmbeddingProvider(input.embeddingProvider)) {
      throw new CredentialValidationError("Unsupported embeddings provider.");
    }
    nextEmbeddingProvider = input.embeddingProvider;
    const resolvedEmbModel =
      input.embeddingModel === undefined || input.embeddingModel === null
        ? getDefaultEmbeddingModel(nextEmbeddingProvider)
        : input.embeddingModel;
    if (
      !isValidEmbeddingModelForProvider(nextEmbeddingProvider, resolvedEmbModel)
    ) {
      throw new CredentialValidationError(
        `Unsupported embedding model for ${nextEmbeddingProvider}.`,
      );
    }
    nextEmbeddingModel = resolvedEmbModel;
  } else if (
    input.embeddingModel !== undefined &&
    input.embeddingModel !== null
  ) {
    if (
      !isValidEmbeddingModelForProvider(
        nextEmbeddingProvider,
        input.embeddingModel,
      )
    ) {
      throw new CredentialValidationError(
        `Unsupported embedding model for ${nextEmbeddingProvider}.`,
      );
    }
    nextEmbeddingModel = input.embeddingModel;
  }

  if (
    nextEmbeddingProvider !== current.embeddingProvider &&
    options.repoStore
  ) {
    const repos = await options.repoStore.listRepositories(userId);
    const conflicting = repos
      .filter(
        (item) =>
          item.embeddingProvider !== null &&
          item.embeddingProvider !== nextEmbeddingProvider,
      )
      .map((item) => ({
        id: item.id,
        fullName: `${item.owner}/${item.name}`,
        embeddingProvider: item.embeddingProvider!,
        embeddingModel: item.embeddingModel,
      }));

    if (conflicting.length > 0) {
      const targetSpec = getEmbeddingSpec(nextEmbeddingProvider);
      const repoNames = conflicting.map((item) => item.fullName).join(", ");
      throw new EmbeddingProviderSwitchError(
        `Re-index required before switching to ${targetSpec.providerLabel} (${targetSpec.model}): ${repoNames} ${conflicting.length === 1 ? "is" : "are"} currently indexed in another vector space.`,
        conflicting,
      );
    }
  }

  const stored = await repo.upsert(userId, {
    llmProvider: nextLlmProvider,
    llmModel: nextLlmModel,
    embeddingProvider: nextEmbeddingProvider,
    embeddingModel: nextEmbeddingModel,
  });

  return {
    llmProvider: stored.llmProvider,
    llmModel: stored.llmModel,
    embeddingProvider: stored.embeddingProvider,
    embeddingModel: stored.embeddingModel,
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
  const preferredUser = await resolveProviderCredential(
    credRepo,
    userId,
    prefs.llmProvider,
    { masterKey: options.masterKey, env: options.env, allowPlatformFallback: false },
  );

  if (preferredUser.apiKey) {
    return {
      ...preferredUser,
      llmProvider: prefs.llmProvider,
      llmModel: prefs.llmModel,
    };
  }

  if (!options.allowPlatformFallback) {
    return {
      ...preferredUser,
      llmProvider: prefs.llmProvider,
      llmModel: prefs.llmModel,
    };
  }

  // In Demo Mode, check any other stored user BYOK LLM key before falling back
  // to platform keys so per-user keys always win.
  for (const candidate of LLM_PROVIDERS) {
    if (candidate === prefs.llmProvider) continue;
    const otherUser = await resolveProviderCredential(credRepo, userId, candidate, {
      masterKey: options.masterKey,
      env: options.env,
      allowPlatformFallback: false,
    });
    if (otherUser.apiKey) {
      return {
        ...otherUser,
        llmProvider: candidate,
        llmModel: getDefaultModelForProvider(candidate),
      };
    }
  }

  const preferredPlatform = await resolveProviderCredential(
    credRepo,
    userId,
    prefs.llmProvider,
    options,
  );
  if (preferredPlatform.apiKey) {
    return {
      ...preferredPlatform,
      llmProvider: prefs.llmProvider,
      llmModel: prefs.llmModel,
    };
  }

  for (const candidate of LLM_PROVIDERS) {
    if (candidate === prefs.llmProvider) continue;
    const otherPlatform = await resolveProviderCredential(credRepo, userId, candidate, options);
    if (otherPlatform.apiKey) {
      return {
        ...otherPlatform,
        llmProvider: candidate,
        llmModel: getDefaultModelForProvider(candidate),
      };
    }
  }

  return {
    ...preferredPlatform,
    llmProvider: prefs.llmProvider,
    llmModel: prefs.llmModel,
  };
}

/**
 * Resolves the embedding provider, 1536-dim model, and decrypted API key for
 * indexing and hybrid search. When `overrideProvider` is supplied (such as a
 * repository's locked `embeddingProvider`), it takes precedence over the
 * workspace default so vector spaces are never mixed.
 */
export async function resolveActiveEmbeddingConfig(
  credRepo: CredentialRepository,
  prefRepo: AiPreferencesRepository,
  userId: string,
  options: MasterKeyOptions & {
    env?: Record<string, string | undefined>;
    allowPlatformFallback?: boolean;
    overrideProvider?: EmbeddingProvider | null;
  } = {},
): Promise<ResolvedEmbeddingConfig> {
  const embeddingProvider =
    options.overrideProvider && isEmbeddingProvider(options.overrideProvider)
      ? options.overrideProvider
      : (await getAiPreferences(prefRepo, userId)).embeddingProvider;

  const embeddingModel = getDefaultEmbeddingModel(embeddingProvider);
  const slot = credentialSlotForEmbeddingProvider(embeddingProvider);
  const resolved = await resolveProviderCredential(
    credRepo,
    userId,
    slot,
    options,
  );

  return {
    ...resolved,
    embeddingProvider,
    embeddingModel,
  };
}
