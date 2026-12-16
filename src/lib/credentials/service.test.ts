import { describe, expect, it, vi } from "vitest";
import { decryptSecret, fingerprintSecret } from "./crypto";
import type {
  CredentialRecord,
  CredentialRepository,
} from "./repository";
import {
  CredentialNotFoundError,
  CredentialValidationError,
  deleteCredential,
  getCredentialSecret,
  listCredentials,
  resolveProviderCredential,
  reuseOpenAiKeyForEmbeddings,
  saveCredential,
  testSavedCredential,
} from "./service";

const MASTER_KEY = Buffer.from("33".repeat(32), "hex");
const API_KEY = "sk-test-0123456789abcdefSECRET";
const FIXED_NOW = new Date("2026-03-04T10:15:00.000Z");

function createFakeRepository() {
  const records = new Map<string, CredentialRecord>();
  const owners = new Map<string, string>();

  function key(userId: string, provider: string) {
    return `${userId}:${provider}`;
  }

  const repo: CredentialRepository = {
    async list(userId) {
      return [...records.entries()]
        .filter(([recordKey]) => owners.get(recordKey) === userId)
        .map(([, record]) => record);
    },
    async find(userId, provider) {
      return records.get(key(userId, provider)) ?? null;
    },
    async upsert(userId, input) {
      const recordKey = key(userId, input.provider);
      const record: CredentialRecord = {
        provider: input.provider,
        encryptedValue: input.encryptedValue,
        fingerprint: input.fingerprint,
        hint: input.hint,
        status: input.status,
        lastValidatedAt: input.lastValidatedAt ?? null,
        updatedAt: FIXED_NOW,
      };
      records.set(recordKey, record);
      owners.set(recordKey, userId);
      return record;
    },
    async setStatus(userId, provider, status, lastValidatedAt) {
      const current = records.get(key(userId, provider));
      if (!current) return null;
      const updated: CredentialRecord = {
        ...current,
        status,
        lastValidatedAt,
        updatedAt: FIXED_NOW,
      };
      records.set(key(userId, provider), updated);
      return updated;
    },
    async remove(userId, provider) {
      const recordKey = key(userId, provider);
      owners.delete(recordKey);
      return records.delete(recordKey);
    },
  };

  return { repo, records };
}

describe("credential service", () => {
  it("encrypts a key at rest and returns only a masked view", async () => {
    const { repo, records } = createFakeRepository();

    const saved = await saveCredential(repo, "user_1", "openai", API_KEY, {
      masterKey: MASTER_KEY,
    });
    const stored = records.get("user_1:openai");

    expect(stored).toBeDefined();
    expect(stored?.encryptedValue).not.toContain(API_KEY);
    expect(
      decryptSecret(stored!.encryptedValue, MASTER_KEY, "user_1:openai"),
    ).toBe(API_KEY);
    expect(() =>
      decryptSecret(stored!.encryptedValue, MASTER_KEY, "user_2:openai"),
    ).toThrow("Unable to decrypt credential");
    expect(stored?.fingerprint).toBe(fingerprintSecret(API_KEY, MASTER_KEY));
    expect(stored?.hint).toBe("CRET");
    expect(stored?.status).toBe("unvalidated");
    expect(saved.maskedKey).toBe("••••••••CRET");
    expect(JSON.stringify(saved)).not.toContain(API_KEY);
    expect(JSON.stringify(saved)).not.toContain(stored!.encryptedValue);
  });

  it("replaces an existing key and resets validation", async () => {
    const { repo, records } = createFakeRepository();
    const newKey = "sk-new-0123456789abcdefNEW2";
    await saveCredential(repo, "user_1", "openai", API_KEY, {
      masterKey: MASTER_KEY,
    });
    await repo.setStatus("user_1", "openai", "valid", FIXED_NOW);

    const saved = await saveCredential(repo, "user_1", "openai", newKey, {
      masterKey: MASTER_KEY,
    });
    const stored = records.get("user_1:openai");

    expect(saved.maskedKey).toBe("••••••••NEW2");
    expect(saved.status).toBe("unvalidated");
    expect(saved.lastValidatedAt).toBeNull();
    expect(stored?.status).toBe("unvalidated");
    expect(stored?.lastValidatedAt).toBeNull();
    expect(stored?.encryptedValue).not.toContain(newKey);
    expect(
      decryptSecret(stored!.encryptedValue, MASTER_KEY, "user_1:openai"),
    ).toBe(newKey);
  });

  it("rejects blank, short, or whitespace-laden keys", async () => {
    const { repo } = createFakeRepository();

    await expect(
      saveCredential(repo, "user_1", "openai", "   ", { masterKey: MASTER_KEY }),
    ).rejects.toBeInstanceOf(CredentialValidationError);
    await expect(
      saveCredential(repo, "user_1", "openai", "short", { masterKey: MASTER_KEY }),
    ).rejects.toBeInstanceOf(CredentialValidationError);
    await expect(
      saveCredential(repo, "user_1", "openai", "sk-with space", {
        masterKey: MASTER_KEY,
      }),
    ).rejects.toBeInstanceOf(CredentialValidationError);
  });

  it("lists credentials masked and in provider order", async () => {
    const { repo } = createFakeRepository();
    await saveCredential(repo, "user_1", "e2b", "e2b_1234567890SECRET", {
      masterKey: MASTER_KEY,
    });
    await saveCredential(repo, "user_1", "openai", API_KEY, {
      masterKey: MASTER_KEY,
    });

    const listed = await listCredentials(repo, "user_1");

    expect(listed.map((entry) => entry.provider)).toEqual(["openai", "e2b"]);
    expect(listed.every((entry) => entry.maskedKey.startsWith("••••••••"))).toBe(
      true,
    );
    expect(JSON.stringify(listed)).not.toContain(API_KEY);
    expect(JSON.stringify(listed)).not.toContain("e2b_1234567890SECRET");
  });

  it("decrypts a stored key for server-side calls", async () => {
    const { repo } = createFakeRepository();
    await saveCredential(repo, "user_1", "anthropic", API_KEY, {
      masterKey: MASTER_KEY,
    });

    await expect(
      getCredentialSecret(repo, "user_1", "anthropic", {
        masterKey: MASTER_KEY,
      }),
    ).resolves.toBe(API_KEY);
    await expect(
      getCredentialSecret(repo, "user_1", "google", { masterKey: MASTER_KEY }),
    ).resolves.toBeNull();
  });

  it("records a successful test connection with a timestamp", async () => {
    const { repo, records } = createFakeRepository();
    await saveCredential(repo, "user_1", "openai", API_KEY, {
      masterKey: MASTER_KEY,
    });
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 200 }),
    ) as unknown as typeof fetch;

    const result = await testSavedCredential(repo, "user_1", "openai", {
      masterKey: MASTER_KEY,
      fetchImpl,
      now: () => FIXED_NOW,
    });

    expect(result.valid).toBe(true);
    expect(result.checkedAt).toEqual(FIXED_NOW);
    expect(result.credential.status).toBe("valid");
    expect(result.credential.lastValidatedAt).toBe(FIXED_NOW.toISOString());
    expect(records.get("user_1:openai")?.lastValidatedAt).toEqual(FIXED_NOW);
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });

  it("records an invalid test connection and keeps the key stored", async () => {
    const { repo, records } = createFakeRepository();
    await saveCredential(repo, "user_1", "e2b", API_KEY, {
      masterKey: MASTER_KEY,
    });
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 401 }),
    ) as unknown as typeof fetch;

    const result = await testSavedCredential(repo, "user_1", "e2b", {
      masterKey: MASTER_KEY,
      fetchImpl,
      now: () => FIXED_NOW,
    });

    expect(result.valid).toBe(false);
    expect(result.credential.status).toBe("invalid");
    expect(records.get("user_1:e2b")?.encryptedValue).toBeTruthy();
    expect(result.message).not.toContain(API_KEY);
  });

  it("fails the test connection when no key is stored", async () => {
    const { repo } = createFakeRepository();

    await expect(
      testSavedCredential(repo, "user_1", "openai", { masterKey: MASTER_KEY }),
    ).rejects.toBeInstanceOf(CredentialNotFoundError);
  });

  it("prefers a user key over a platform fallback", async () => {
    const { repo } = createFakeRepository();
    await saveCredential(repo, "user_1", "openai", API_KEY, {
      masterKey: MASTER_KEY,
    });

    const resolved = await resolveProviderCredential(repo, "user_1", "openai", {
      masterKey: MASTER_KEY,
      env: { PLATFORM_OPENAI_API_KEY: "platform-key-123" },
      allowPlatformFallback: true,
    });

    expect(resolved).toEqual({
      provider: "openai",
      apiKey: API_KEY,
      source: "user",
    });
  });

  it("falls back to a platform key only when demo fallback is enabled", async () => {
    const { repo } = createFakeRepository();

    const disabled = await resolveProviderCredential(repo, "user_1", "openai", {
      masterKey: MASTER_KEY,
      env: { PLATFORM_OPENAI_API_KEY: "platform-key-123" },
    });
    const fallback = await resolveProviderCredential(repo, "user_1", "openai", {
      masterKey: MASTER_KEY,
      env: { PLATFORM_OPENAI_API_KEY: "platform-key-123" },
      allowPlatformFallback: true,
    });
    const missing = await resolveProviderCredential(repo, "user_1", "e2b", {
      masterKey: MASTER_KEY,
      env: { PLATFORM_OPENAI_API_KEY: "platform-key-123" },
      allowPlatformFallback: true,
    });

    expect(disabled).toEqual({
      provider: "openai",
      apiKey: null,
      source: "none",
    });
    expect(fallback).toEqual({
      provider: "openai",
      apiKey: "platform-key-123",
      source: "platform",
    });
    expect(missing).toEqual({
      provider: "e2b",
      apiKey: null,
      source: "none",
    });
  });

  it("removes a stored credential", async () => {
    const { repo } = createFakeRepository();
    await saveCredential(repo, "user_1", "google", API_KEY, {
      masterKey: MASTER_KEY,
    });

    await expect(deleteCredential(repo, "user_1", "google")).resolves.toBe(true);
    await expect(listCredentials(repo, "user_1")).resolves.toEqual([]);
    await expect(deleteCredential(repo, "user_1", "google")).resolves.toBe(
      false,
    );
  });

  it("reuses a stored OpenAI key for embeddings without exposing plaintext", async () => {
    const { repo, records } = createFakeRepository();

    await expect(
      reuseOpenAiKeyForEmbeddings(repo, "user_1", { masterKey: MASTER_KEY }),
    ).rejects.toBeInstanceOf(CredentialNotFoundError);

    await saveCredential(repo, "user_1", "openai", API_KEY, {
      masterKey: MASTER_KEY,
    });
    const copied = await reuseOpenAiKeyForEmbeddings(repo, "user_1", {
      masterKey: MASTER_KEY,
    });

    expect(copied).toMatchObject({
      provider: "embeddings",
      status: "unvalidated",
      maskedKey: "••••••••CRET",
    });
    expect(JSON.stringify(copied)).not.toContain(API_KEY);
    expect(
      decryptSecret(
        records.get("user_1:embeddings")!.encryptedValue,
        MASTER_KEY,
        "user_1:embeddings",
      ),
    ).toBe(API_KEY);
  });
});
