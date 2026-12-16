import {
  decryptSecret,
  encryptSecret,
  fingerprintSecret,
  keyHint,
  maskSecret,
  parseMasterKey,
  CREDENTIALS_KEY_ENV,
} from "./crypto";
import {
  CREDENTIAL_PROVIDERS,
  providerDefinition,
  type CredentialProvider,
  type CredentialStatus,
} from "./providers";
import type {
  CredentialRecord,
  CredentialRepository,
} from "./repository";
import {
  validateCredential,
  type CredentialValidation,
  type ValidateCredentialDeps,
} from "./validate";

export type PublicCredential = {
  provider: CredentialProvider;
  status: CredentialStatus;
  maskedKey: string;
  lastValidatedAt: string | null;
  updatedAt: string;
};

export type TestCredentialResult = CredentialValidation & {
  credential: PublicCredential;
};

export type ResolvedCredential = {
  provider: CredentialProvider;
  apiKey: string | null;
  source: "user" | "platform" | "none";
};

export type MasterKeyOptions = {
  masterKey?: Buffer | string;
};

export class CredentialValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialValidationError";
  }
}

export class CredentialNotFoundError extends Error {
  constructor(provider: CredentialProvider) {
    super(`No ${providerDefinition(provider).label} key is stored.`);
    this.name = "CredentialNotFoundError";
  }
}

const MIN_KEY_LENGTH = 8;
const MAX_KEY_LENGTH = 512;

/**
 * Trimmed, shape-checked API key. Error messages name the problem without ever
 * echoing the value.
 */
export function normalizeApiKey(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new CredentialValidationError("API key is required.");
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    throw new CredentialValidationError("API key is required.");
  }
  if (trimmed.length < MIN_KEY_LENGTH) {
    throw new CredentialValidationError(
      "API key is too short to be valid.",
    );
  }
  if (trimmed.length > MAX_KEY_LENGTH) {
    throw new CredentialValidationError("API key is too long.");
  }
  if (/\s/.test(trimmed)) {
    throw new CredentialValidationError(
      "API key must not contain whitespace.",
    );
  }

  return trimmed;
}

export function toPublicCredential(record: CredentialRecord): PublicCredential {
  return {
    provider: record.provider,
    status: record.status,
    maskedKey: maskSecret(record.hint),
    lastValidatedAt: record.lastValidatedAt?.toISOString() ?? null,
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** Binds ciphertext to the owning row so it cannot be replayed elsewhere. */
function credentialAad(userId: string, provider: CredentialProvider): string {
  return `${userId}:${provider}`;
}

export async function listCredentials(
  repo: CredentialRepository,
  userId: string,
): Promise<PublicCredential[]> {
  const records = await repo.list(userId);
  const order = new Map(
    CREDENTIAL_PROVIDERS.map((provider, index) => [provider, index]),
  );

  return records
    .sort(
      (left, right) =>
        (order.get(left.provider) ?? 0) - (order.get(right.provider) ?? 0),
    )
    .map(toPublicCredential);
}

/**
 * Encrypts and upserts a user key. Saving always resets validation to
 * `unvalidated` so a changed key cannot inherit an old valid badge.
 */
export async function saveCredential(
  repo: CredentialRepository,
  userId: string,
  provider: CredentialProvider,
  rawApiKey: unknown,
  options: MasterKeyOptions = {},
): Promise<PublicCredential> {
  const apiKey = normalizeApiKey(rawApiKey);
  const record = await repo.upsert(userId, {
    provider,
    encryptedValue: encryptSecret(
      apiKey,
      options.masterKey,
      credentialAad(userId, provider),
    ),
    fingerprint: fingerprintSecret(apiKey, options.masterKey),
    hint: keyHint(apiKey),
    status: "unvalidated",
    lastValidatedAt: null,
  });

  return toPublicCredential(record);
}

export async function getCredentialSecret(
  repo: CredentialRepository,
  userId: string,
  provider: CredentialProvider,
  options: MasterKeyOptions = {},
): Promise<string | null> {
  const record = await repo.find(userId, provider);
  if (!record) {
    return null;
  }

  return decryptSecret(
    record.encryptedValue,
    options.masterKey,
    credentialAad(userId, provider),
  );
}

export async function deleteCredential(
  repo: CredentialRepository,
  userId: string,
  provider: CredentialProvider,
): Promise<boolean> {
  return repo.remove(userId, provider);
}

/**
 * Copies the user's stored OpenAI key into the `embeddings` vault slot on the
 * server so plaintext never leaves the backend.
 */
export async function reuseOpenAiKeyForEmbeddings(
  repo: CredentialRepository,
  userId: string,
  options: MasterKeyOptions = {},
): Promise<PublicCredential> {
  const openaiKey = await getCredentialSecret(repo, userId, "openai", options);
  if (!openaiKey) {
    throw new CredentialNotFoundError("openai");
  }

  return saveCredential(repo, userId, "embeddings", openaiKey, options);
}

export type TestCredentialDeps = ValidateCredentialDeps & MasterKeyOptions;

/**
 * Decrypts the stored key, performs a real provider call, then persists the
 * valid/invalid result with the validation timestamp.
 */
export async function testSavedCredential(
  repo: CredentialRepository,
  userId: string,
  provider: CredentialProvider,
  deps: TestCredentialDeps = {},
): Promise<TestCredentialResult> {
  const record = await repo.find(userId, provider);
  if (!record) {
    throw new CredentialNotFoundError(provider);
  }

  const apiKey = decryptSecret(
    record.encryptedValue,
    deps.masterKey,
    credentialAad(userId, provider),
  );
  const validation = await validateCredential(provider, apiKey, deps);
  const updated = await repo.setStatus(
    userId,
    provider,
    validation.valid ? "valid" : "invalid",
    validation.checkedAt,
  );

  if (!updated) {
    throw new CredentialNotFoundError(provider);
  }

  return {
    ...validation,
    credential: toPublicCredential(updated),
  };
}

/**
 * Resolves the key the server should use for a provider call. A user's own key
 * always wins. Platform keys are a Demo Mode fallback only, so callers must opt
 * in with `allowPlatformFallback`; normal runs never silently bill the platform.
 */
export async function resolveProviderCredential(
  repo: CredentialRepository,
  userId: string,
  provider: CredentialProvider,
  options: MasterKeyOptions & {
    env?: Record<string, string | undefined>;
    allowPlatformFallback?: boolean;
  } = {},
): Promise<ResolvedCredential> {
  const userKey = await getCredentialSecret(repo, userId, provider, options);
  if (userKey) {
    return { provider, apiKey: userKey, source: "user" };
  }

  if (!options.allowPlatformFallback) {
    return { provider, apiKey: null, source: "none" };
  }

  const env = options.env ?? process.env;
  const platformKey = env[providerDefinition(provider).platformEnvKey]?.trim();

  if (platformKey) {
    return { provider, apiKey: platformKey, source: "platform" };
  }

  return { provider, apiKey: null, source: "none" };
}

/** True when the server master key is present and well-formed. */
export function isCredentialVaultConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  try {
    parseMasterKey(env[CREDENTIALS_KEY_ENV]);
    return true;
  } catch {
    return false;
  }
}
