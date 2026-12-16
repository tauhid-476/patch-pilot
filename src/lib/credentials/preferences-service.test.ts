import { describe, expect, it } from "vitest";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import type {
  AiPreferencesRecord,
  AiPreferencesRepository,
} from "./preferences-repository";
import {
  EmbeddingProviderSwitchError,
  getAiPreferences,
  resolveActiveEmbeddingConfig,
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
        embeddingProvider: input.embeddingProvider,
        embeddingModel: input.embeddingModel,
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

function createFakeRepoStore(repos: RepositoryRecord[]): Pick<RepoStore, "listRepositories"> {
  return {
    async listRepositories(userId) {
      return repos.filter((repo) => repo.userId === userId);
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
      embeddingProvider: "openai",
      embeddingModel: "text-embedding-3-small",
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
      embeddingProvider: "openai",
      embeddingModel: "text-embedding-3-small",
      updatedAt: "2026-04-01T12:00:00.000Z",
    });

    const updatedEmbeddings = await saveAiPreferences(repo, "user_1", {
      embeddingProvider: "google",
    });
    expect(updatedEmbeddings).toEqual({
      llmProvider: "anthropic",
      llmModel: "claude-sonnet-4-6",
      embeddingProvider: "google",
      embeddingModel: "gemini-embedding-001",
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

    await expect(
      saveAiPreferences(repo, "user_1", {
        embeddingProvider: "anthropic",
      }),
    ).rejects.toBeInstanceOf(CredentialValidationError);

    await expect(
      saveAiPreferences(repo, "user_1", {
        embeddingProvider: "google",
        embeddingModel: "text-embedding-3-small",
      }),
    ).rejects.toBeInstanceOf(CredentialValidationError);
  });

  it("blocks switching embedding providers while repositories are indexed in another vector space", async () => {
    const prefRepo = createFakePrefRepo();
    const repoStore = createFakeRepoStore([
      {
        id: "repo-1",
        userId: "user_1",
        installationId: 1,
        githubRepoId: 42,
        owner: "octocat",
        name: "patch-pilot",
        defaultBranch: "main",
        lastIndexedCommit: "abc1234",
        embeddingProvider: "openai",
        embeddingModel: "text-embedding-3-small",
        status: "indexed",
        chunkCount: 12,
        createdAt: new Date("2026-04-01T12:00:00.000Z"),
      },
    ]);

    await expect(
      saveAiPreferences(
        prefRepo,
        "user_1",
        { embeddingProvider: "google" },
        { repoStore },
      ),
    ).rejects.toBeInstanceOf(EmbeddingProviderSwitchError);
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

  it("resolves OpenAI and Google embedding configs and honors repository provider overrides", async () => {
    const prefRepo = createFakePrefRepo();
    const credRepo = createFakeCredRepo();

    await saveCredential(credRepo, "user_1", "embeddings", "sk-embed-openai-123", {
      masterKey: MASTER_KEY,
    });
    await saveCredential(credRepo, "user_1", "google", "AIzaSyEmbedGoogle123", {
      masterKey: MASTER_KEY,
    });

    const openAiResolved = await resolveActiveEmbeddingConfig(
      credRepo,
      prefRepo,
      "user_1",
      { masterKey: MASTER_KEY },
    );
    expect(openAiResolved).toEqual({
      provider: "embeddings",
      embeddingProvider: "openai",
      embeddingModel: "text-embedding-3-small",
      apiKey: "sk-embed-openai-123",
      source: "user",
    });

    await saveAiPreferences(prefRepo, "user_1", {
      embeddingProvider: "google",
    });

    const googleResolved = await resolveActiveEmbeddingConfig(
      credRepo,
      prefRepo,
      "user_1",
      { masterKey: MASTER_KEY },
    );
    expect(googleResolved).toEqual({
      provider: "google",
      embeddingProvider: "google",
      embeddingModel: "gemini-embedding-001",
      apiKey: "AIzaSyEmbedGoogle123",
      source: "user",
    });

    const overridden = await resolveActiveEmbeddingConfig(
      credRepo,
      prefRepo,
      "user_1",
      { masterKey: MASTER_KEY, overrideProvider: "openai" },
    );
    expect(overridden).toEqual({
      provider: "embeddings",
      embeddingProvider: "openai",
      embeddingModel: "text-embedding-3-small",
      apiKey: "sk-embed-openai-123",
      source: "user",
    });
  });

  it("falls back to any configured platform LLM key in demo mode when user has no BYOK keys", async () => {
    const prefRepo = createFakePrefRepo();
    const credRepo = createFakeCredRepo();

    const resolved = await resolveActiveLlmConfig(credRepo, prefRepo, "user_no_keys", {
      masterKey: MASTER_KEY,
      allowPlatformFallback: true,
      env: { PLATFORM_ANTHROPIC_API_KEY: "sk-ant-platform-demo" },
    });

    expect(resolved).toEqual({
      provider: "anthropic",
      llmProvider: "anthropic",
      llmModel: "claude-sonnet-4-6",
      apiKey: "sk-ant-platform-demo",
      source: "platform",
    });
  });
});
