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

const MASTER_KEY = Buffer.from("55".repeat(32), "hex");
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

describe("POST /api/settings/credentials/[provider]/test", () => {
  const originalKey = process.env.CREDENTIALS_ENCRYPTION_KEY;
  const fetchMock = vi.fn();

  afterAll(() => {
    vi.unstubAllGlobals();
    if (originalKey === undefined) {
      delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    } else {
      process.env.CREDENTIALS_ENCRYPTION_KEY = originalKey;
    }
  });

  beforeEach(() => {
    process.env.CREDENTIALS_ENCRYPTION_KEY = MASTER_KEY.toString("hex");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    getServerSession.mockReset();
    getServerSession.mockResolvedValue(SESSION);
    getCredentialRepository.mockReset();
  });

  it("runs a real validation call and records the result", async () => {
    const { repo, records } = createRepository();
    getCredentialRepository.mockReturnValue(repo);
    await saveCredential(repo, "user_1", "openai", API_KEY, {
      masterKey: MASTER_KEY,
    });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));

    const response = await POST(new Request("http://localhost"), context("openai"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.valid).toBe(false);
    expect(body.credential.status).toBe("invalid");
    expect(JSON.stringify(body)).not.toContain(API_KEY);
    expect(records.get("openai")?.status).toBe("invalid");
    expect(records.get("openai")?.lastValidatedAt).toBeInstanceOf(Date);
  });

  it("returns 404 when no key is stored for that provider", async () => {
    const { repo } = createRepository();
    getCredentialRepository.mockReturnValue(repo);

    const response = await POST(new Request("http://localhost"), context("e2b"));

    expect(response.status).toBe(404);
  });

  it("rejects an unknown provider", async () => {
    const { repo } = createRepository();
    getCredentialRepository.mockReturnValue(repo);

    const response = await POST(
      new Request("http://localhost"),
      context("not-a-provider"),
    );

    expect(response.status).toBe(400);
  });

  it("requires an authenticated session", async () => {
    getServerSession.mockResolvedValue(null);

    const response = await POST(new Request("http://localhost"), context("openai"));

    expect(response.status).toBe(401);
  });
});
