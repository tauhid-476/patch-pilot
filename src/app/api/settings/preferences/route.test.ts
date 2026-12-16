import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AiPreferencesRecord,
  AiPreferencesRepository,
} from "@/lib/credentials/preferences-repository";

const { getServerSession, getAiPreferencesRepository, getRepoStore } =
  vi.hoisted(() => ({
    getServerSession: vi.fn(),
    getAiPreferencesRepository: vi.fn(),
    getRepoStore: vi.fn(),
  }));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/credentials/preferences-repository", () => ({
  getAiPreferencesRepository,
}));
vi.mock("@/lib/repos/repository", () => ({ getRepoStore }));

import { GET, PUT } from "./route";

function createFakeRepo(): AiPreferencesRepository {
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

describe("/api/settings/preferences", () => {
  beforeEach(() => {
    getServerSession.mockReset();
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    getAiPreferencesRepository.mockReset();
    getAiPreferencesRepository.mockReturnValue(createFakeRepo());
    getRepoStore.mockReset();
    getRepoStore.mockReturnValue({
      listRepositories: vi.fn(async () => []),
    });
  });

  it("requires an authenticated session", async () => {
    getServerSession.mockResolvedValue(null);

    expect((await GET()).status).toBe(401);
    expect(
      (
        await PUT(
          new Request("http://localhost/api/settings/preferences", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ llmProvider: "openai", llmModel: "gpt-4.1" }),
          }),
        )
      ).status,
    ).toBe(401);
  });

  it("reads default preferences and updates them via PUT", async () => {
    const initial = await GET();
    expect(initial.status).toBe(200);
    expect(await initial.json()).toEqual({
      preferences: {
        llmProvider: "openai",
        llmModel: "gpt-4.1",
        embeddingProvider: "openai",
        embeddingModel: "text-embedding-3-small",
        updatedAt: null,
      },
    });

    const updated = await PUT(
      new Request("http://localhost/api/settings/preferences", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          llmProvider: "google",
          llmModel: "gemini-3.6-flash",
          embeddingProvider: "google",
        }),
      }),
    );

    expect(updated.status).toBe(200);
    expect(await updated.json()).toEqual({
      preferences: {
        llmProvider: "google",
        llmModel: "gemini-3.6-flash",
        embeddingProvider: "google",
        embeddingModel: "gemini-embedding-001",
        updatedAt: "2026-04-01T12:00:00.000Z",
      },
    });
  });

  it("returns 409 when switching embedding providers while a repo is indexed with another provider", async () => {
    getRepoStore.mockReturnValue({
      listRepositories: vi.fn(async () => [
        {
          id: "repo-1",
          userId: "user_1",
          owner: "octocat",
          name: "patch-pilot",
          embeddingProvider: "openai",
          embeddingModel: "text-embedding-3-small",
        },
      ]),
    });

    const res = await PUT(
      new Request("http://localhost/api/settings/preferences", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ embeddingProvider: "google" }),
      }),
    );

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toContain("Re-index required");
    expect(body.conflictingRepos).toHaveLength(1);
  });

  it("rejects invalid provider or model combinations", async () => {
    const bad = await PUT(
      new Request("http://localhost/api/settings/preferences", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          llmProvider: "google",
          llmModel: "claude-sonnet-4-6",
        }),
      }),
    );

    expect(bad.status).toBe(400);
  });
});
