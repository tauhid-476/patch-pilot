import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CredentialRecord,
  CredentialRepository,
} from "@/lib/credentials/repository";
import { saveCredential } from "@/lib/credentials/service";

const { getServerSession, getCredentialRepository } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getCredentialRepository: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/credentials/repository", () => ({ getCredentialRepository }));

import { DELETE } from "./route";

const MASTER_KEY = Buffer.from("66".repeat(32), "hex");
const API_KEY = "sk-test-0123456789abcdefSECRET";
const SESSION = { user: { id: "user_1" } };

function createRepository() {
  const records = new Map<string, CredentialRecord>();
  const repo: CredentialRepository = {
    async list() {
      return [...records.values()];
    },
    async find(_userId, provider) {
      return records.get(provider) ?? null;
    },
    async upsert(_userId, input) {
      const record: CredentialRecord = {
        ...input,
        lastValidatedAt: input.lastValidatedAt ?? null,
        updatedAt: new Date("2026-03-04T10:15:00.000Z"),
      };
      records.set(input.provider, record);
      return record;
    },
    async setStatus(_userId, provider, status, lastValidatedAt) {
      const current = records.get(provider);
      if (!current) return null;
      const updated = { ...current, status, lastValidatedAt };
      records.set(provider, updated);
      return updated;
    },
    async remove(_userId, provider) {
      return records.delete(provider);
    },
  };

  return { repo, records };
}

function context(provider: string) {
  return { params: Promise.resolve({ provider }) };
}

function deleteRequest() {
  return new Request("http://localhost", { method: "DELETE" });
}

describe("DELETE /api/settings/credentials/[provider]", () => {
  beforeEach(() => {
    getServerSession.mockReset();
    getServerSession.mockResolvedValue(SESSION);
    getCredentialRepository.mockReset();
  });

  it("removes a stored key", async () => {
    const { repo, records } = createRepository();
    getCredentialRepository.mockReturnValue(repo);
    await saveCredential(repo, "user_1", "openai", API_KEY, {
      masterKey: MASTER_KEY,
    });

    const response = await DELETE(deleteRequest(), context("openai"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ removed: true });
    expect(records.has("openai")).toBe(false);
  });

  it("rejects unknown providers", async () => {
    getCredentialRepository.mockReturnValue(createRepository().repo);

    const response = await DELETE(deleteRequest(), context("nope"));

    expect(response.status).toBe(400);
  });

  it("requires an authenticated session", async () => {
    getServerSession.mockResolvedValue(null);

    const response = await DELETE(deleteRequest(), context("openai"));

    expect(response.status).toBe(401);
  });
});
