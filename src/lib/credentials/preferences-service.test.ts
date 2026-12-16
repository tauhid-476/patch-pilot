import { describe, expect, it } from "vitest";
import type {
  AiPreferencesRecord,
  AiPreferencesRepository,
} from "./preferences-repository";
import {
  getAiPreferences,
  resolveActiveLlmConfig,
  saveAiPreferences,
} from "./preferences-service";
import type { CredentialRecord, CredentialRepository } from "./repository";
import { CredentialValidationError, saveCredential } from "./service";

const MASTER_KEY = Buffer.from("33".repeat(32), "hex");

function createFakePrefRepo(): AiPreferencesRepository {
  const store = new Map<string, AiPreferencesRecord>();
  return {
    async find(userId) {
      return store.get(userId) ?? null;
    },
    async upsert(userId, input) {
      const record: AiPreferencesRecord = {
        llmProvider: input.llmProvider,
        llmModel: input.llmModel,
        updatedAt: new Date("2026-04-01T12:00:00.000Z"),
      };
      store.set(userId, record);
      return record;
    },
  };
}

function createFakeCredRepo(): CredentialRepository {
  const store = new Map<string, CredentialRecord>();
  return {
    async list() {
      return [...store.values()];
    },
    async find(userId, provider) {
      return store.get(`${userId}:${provider}`) ?? null;
    },
    async upsert(userId, input) {
      const record: CredentialRecord = {
        provider: input.provider,
        encryptedValue: input.encryptedValue,
        fingerprint: input.fingerprint,
        hint: input.hint,
        status: input.status,
        lastValidatedAt: input.lastValidatedAt ?? null,
        updatedAt: new Date("2026-04-01T12:00:00.000Z"),
      };
      store.set(`${userId}:${input.provider}`, record);
      return record;
    },
    async setStatus() {
      return null;
    },
    async remove() {
      return false;
    },
  };
}

describe("AI preferences service", () => {
  it("returns sensible defaults when no preference is saved", async () => {
    const repo = createFakePrefRepo();
    const prefs = await getAiPreferences(repo, "user_1");

    expect(prefs).toEqual({
      llmProvider: "openai",
      llmModel: "gpt-4.1",
      updatedAt: null,
    });
  });

  it("saves curated provider and model choices and rejects mismatched models", async () => {
    const repo = createFakePrefRepo();

    const saved = await saveAiPreferences(repo, "user_1", {
      llmProvider: "anthropic",
      llmModel: "claude-sonnet-4-6",
    });

    expect(saved).toEqual({
      llmProvider: "anthropic",
      llmModel: "claude-sonnet-4-6",
      updatedAt: "2026-04-01T12:00:00.000Z",
    });

    await expect(
      saveAiPreferences(repo, "user_1", {
        llmProvider: "anthropic",
        llmModel: "gpt-4.1",
      }),
    ).rejects.toBeInstanceOf(CredentialValidationError);

    await expect(
      saveAiPreferences(repo, "user_1", {
        llmProvider: "unknown",
        llmModel: "gpt-4.1",
      }),
    ).rejects.toBeInstanceOf(CredentialValidationError);
  });

  it("resolves active LLM provider, model, and decrypted credential together", async () => {
    const prefRepo = createFakePrefRepo();
    const credRepo = createFakeCredRepo();

    await saveAiPreferences(prefRepo, "user_1", {
      llmProvider: "google",
      llmModel: "gemini-3.6-flash",
    });
    await saveCredential(credRepo, "user_1", "google", "AIzaSyTestKey123456", {
      masterKey: MASTER_KEY,
    });

    const resolved = await resolveActiveLlmConfig(credRepo, prefRepo, "user_1", {
      masterKey: MASTER_KEY,
    });

    expect(resolved).toEqual({
      provider: "google",
      llmProvider: "google",
      llmModel: "gemini-3.6-flash",
      apiKey: "AIzaSyTestKey123456",
      source: "user",
    });
  });
});
