import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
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

import { POST } from "./route";

const MASTER_KEY = "44".repeat(32);
const API_KEY = "sk-proj-0123456789abcdefSECRET";

function createFakeRepo(): CredentialRepository {
  const store = new Map<string, CredentialRecord>();
  return {
    async list() {
      return [...store.values()];
    },
    async find(_userId, provider) {
      return store.get(provider) ?? null;
    },
    async upsert(_userId, input) {
      const record: CredentialRecord = {
        provider: input.provider,
        encryptedValue: input.encryptedValue,
        fingerprint: input.fingerprint,
        hint: input.hint,
        status: input.status,
        lastValidatedAt: input.lastValidatedAt ?? null,
        updatedAt: new Date("2026-04-01T12:00:00.000Z"),
      };
      store.set(input.provider, record);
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

describe("/api/settings/credentials/embeddings/reuse-openai", () => {
  const originalKey = process.env.CREDENTIALS_ENCRYPTION_KEY;

  afterAll(() => {
    if (originalKey === undefined) delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    else process.env.CREDENTIALS_ENCRYPTION_KEY = originalKey;
  });

  beforeEach(() => {
    process.env.CREDENTIALS_ENCRYPTION_KEY = MASTER_KEY;
    getServerSession.mockReset();
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    getCredentialRepository.mockReset();
    getCredentialRepository.mockReturnValue(createFakeRepo());
  });

  it("requires auth and vault master key", async () => {
    getServerSession.mockResolvedValue(null);
    expect((await POST()).status).toBe(401);

    getServerSession.mockResolvedValue({ user: { id: "user_1" } });
    delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    expect((await POST()).status).toBe(503);
  });

  it("returns 404 when no OpenAI key is stored", async () => {
    const response = await POST();
    expect(response.status).toBe(404);
  });

  it("copies stored OpenAI key into embeddings and returns only masked state", async () => {
    const repo = createFakeRepo();
    getCredentialRepository.mockReturnValue(repo);
    await saveCredential(repo, "user_1", "openai", API_KEY);

    const response = await POST();
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.credential).toMatchObject({
      provider: "embeddings",
      status: "unvalidated",
      maskedKey: "••••••••CRET",
    });
    expect(JSON.stringify(body)).not.toContain(API_KEY);
  });
});
