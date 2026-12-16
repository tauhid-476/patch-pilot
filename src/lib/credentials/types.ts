export const CREDENTIAL_PROVIDERS = [
  "openai",
  "anthropic",
  "google",
  "embeddings",
  "e2b",
] as const;

export type CredentialProvider = (typeof CREDENTIAL_PROVIDERS)[number];

export const CREDENTIAL_STATUSES = [
  "unvalidated",
  "valid",
  "invalid",
] as const;

export type CredentialStatus = (typeof CREDENTIAL_STATUSES)[number];
