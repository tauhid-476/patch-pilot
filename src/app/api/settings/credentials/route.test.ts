import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CredentialRecord,
  CredentialRepository,
} from "@/lib/credentials/repository";

const { getServerSession, getCredentialRepository } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getCredentialRepository: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/credentials/repository", () => ({ getCredentialRepository }));

import { GET, POST } from "./route";

const MASTER_KEY = "44".repeat(32);
const API_KEY = "sk-api-0123456789abcdefSECRET";
const SESSION = {
  user: { id: "user_1", name: "Maya", email: "maya@example.com" },
};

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
        provider: input.provider,
        encryptedValue: input.encryptedValue,
        fingerprint: input.fingerprint,
        hint: input.hint,
        status: input.status,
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

function jsonRequest(body: unknown) {
  return new Request("http://localhost:3000/api/settings/credentials", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("/api/settings/credentials", () => {
  const originalKey = process.env.CREDENTIALS_ENCRYPTION_KEY;

  afterAll(() => {
    if (originalKey === undefined) {
      delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    } else {
      process.env.CREDENTIALS_ENCRYPTION_KEY = originalKey;
    }
  });

  beforeEach(() => {
    process.env.CREDENTIALS_ENCRYPTION_KEY = MASTER_KEY;
    getServerSession.mockReset();
    getServerSession.mockResolvedValue(SESSION);
    getCredentialRepository.mockReset();
    getCredentialRepository.mockReturnValue(createRepository().repo);
  });

  it("requires an authenticated session", async () => {
    getServerSession.mockResolvedValue(null);

    const response = await GET();

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(getCredentialRepository).not.toHaveBeenCalled();
  });

  it("stores a key and returns only its masked state", async () => {
    const { repo, records } = createRepository();
    getCredentialRepository.mockReturnValue(repo);

    const response = await POST(
      jsonRequest({ provider: "openai", apiKey: API_KEY }),
    );
    const body = await response.json();
    const stored = records.get("openai");

    expect(response.status).toBe(201);
    expect(body.credential).toMatchObject({
      provider: "openai",
      status: "unvalidated",
      maskedKey: "••••••••CRET",
    });
    expect(JSON.stringify(body)).not.toContain(API_KEY);
    expect(JSON.stringify(body)).not.toContain(stored!.encryptedValue);
    expect(stored?.encryptedValue).not.toContain(API_KEY);
  });

  it("rejects unknown providers and malformed keys", async () => {
    const unknown = await POST(
      jsonRequest({ provider: "not-a-provider", apiKey: API_KEY }),
    );
    const short = await POST(
      jsonRequest({ provider: "openai", apiKey: "short" }),
    );

    expect(unknown.status).toBe(400);
    expect(short.status).toBe(400);
    expect(await short.json()).toMatchObject({
      error: "API key is too short to be valid.",
    });
  });

  it("lists stored credentials without plaintext or ciphertext", async () => {
    const { repo } = createRepository();
    getCredentialRepository.mockReturnValue(repo);
    await POST(jsonRequest({ provider: "openai", apiKey: API_KEY }));

    const response = await GET();
    const body = await response.json();
    const serialized = JSON.stringify(body);

    expect(response.status).toBe(200);
    expect(body.credentials).toHaveLength(1);
    expect(body.credentials[0].maskedKey).toBe("••••••••CRET");
    expect(serialized).not.toContain(API_KEY);
    expect(serialized).not.toContain("encrypted");
  });

  it("refuses to store a key when the master key is missing", async () => {
    delete process.env.CREDENTIALS_ENCRYPTION_KEY;

    const response = await POST(
      jsonRequest({ provider: "openai", apiKey: API_KEY }),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("CREDENTIALS_ENCRYPTION_KEY"),
    });
  });
});
