import { describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIMENSIONS } from "@/lib/credentials/providers";
import {
  EmbeddingsConfigurationError,
  EmbeddingsKeyError,
  EmbeddingsProviderError,
  createEmbeddingsClient,
  formatChunkForEmbedding,
} from "./client";

function unitVector(seed = 0.01): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, (_, idx) =>
    idx === 0 ? 1 : seed,
  );
}

describe("embeddings client", () => {
  it("generates 1536-dim OpenAI embeddings with text-embedding-3-small", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(
        JSON.stringify({
          data: [
            { index: 1, embedding: unitVector(0.02) },
            { index: 0, embedding: unitVector(0.01) },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const client = createEmbeddingsClient({ fetchImpl });
    const vectors = await client.embedTexts({
      provider: "openai",
      apiKey: "sk-test-openai-secret",
      texts: ["first chunk", "second chunk"],
    });

    expect(calls[0]?.url).toBe("https://api.openai.com/v1/embeddings");
    const parsedBody = JSON.parse(String(calls[0]?.init.body));
    expect(parsedBody).toEqual({
      model: "text-embedding-3-small",
      input: ["first chunk", "second chunk"],
      dimensions: 1536,
    });
    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toHaveLength(1536);
    expect(vectors[0]?.[1]).toBe(0.01);
    expect(vectors[1]?.[1]).toBe(0.02);
  });

  it("generates 1536-dim Google gemini-embedding-001 embeddings via batchEmbedContents and embedContent", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      if (String(url).endsWith(":batchEmbedContents")) {
        return new Response(
          JSON.stringify({
            embeddings: [
              { values: unitVector(0.11) },
              { values: unitVector(0.22) },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          embedding: { values: unitVector(0.33) },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const client = createEmbeddingsClient({ fetchImpl });

    const docVectors = await client.embedTexts({
      provider: "google",
      apiKey: "AIzaSySecretGoogleKey",
      texts: ["chunk one", "chunk two"],
    });

    expect(calls[0]?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents",
    );
    expect(calls[0]?.url).not.toContain("AIzaSySecretGoogleKey");
    expect((calls[0]?.init.headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "AIzaSySecretGoogleKey",
    );
    const batchBody = JSON.parse(String(calls[0]?.init.body));
    expect(batchBody.requests).toHaveLength(2);
    expect(batchBody.requests[0]).toMatchObject({
      model: "models/gemini-embedding-001",
      outputDimensionality: 1536,
      taskType: "RETRIEVAL_DOCUMENT",
    });
    expect(docVectors).toHaveLength(2);
    expect(docVectors[0]).toHaveLength(1536);

    const queryVector = await client.embedQuery({
      provider: "google",
      apiKey: "AIzaSySecretGoogleKey",
      query: "verify webhook signature",
    });
    expect(calls[1]?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent",
    );
    const queryBody = JSON.parse(String(calls[1]?.init.body));
    expect(queryBody).toMatchObject({
      model: "models/gemini-embedding-001",
      outputDimensionality: 1536,
      taskType: "RETRIEVAL_QUERY",
    });
    expect(queryVector).toHaveLength(1536);
    expect(queryVector[1]).toBe(0.33);
  });

  it("rejects empty keys, invalid provider keys, and unexpected vector dimensions without leaking secrets", async () => {
    const clientNoFetch = createEmbeddingsClient({
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });

    await expect(
      clientNoFetch.embedTexts({
        provider: "openai",
        apiKey: "   ",
        texts: ["hello"],
      }),
    ).rejects.toBeInstanceOf(EmbeddingsConfigurationError);

    const secret = "sk-very-secret-token";
    const unauthorizedClient = createEmbeddingsClient({
      fetchImpl: vi.fn(async () => new Response("bad key", { status: 401 })) as unknown as typeof fetch,
    });
    await expect(
      unauthorizedClient.embedQuery({
        provider: "openai",
        apiKey: secret,
        query: "auth",
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof EmbeddingsKeyError &&
        !err.message.includes(secret),
    );

    const wrongDimClient = createEmbeddingsClient({
      fetchImpl: vi.fn(
        async () =>
          new Response(
            JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2] }] }),
            { status: 200 },
          ),
      ) as unknown as typeof fetch,
    });
    await expect(
      wrongDimClient.embedQuery({
        provider: "openai",
        apiKey: secret,
        query: "auth",
      }),
    ).rejects.toBeInstanceOf(EmbeddingsProviderError);
  });

  it("formats chunk metadata header and caps oversized content", () => {
    const formatted = formatChunkForEmbedding(
      {
        filePath: "src/lib/auth.ts",
        symbolName: "requireServerSession",
        content: "a".repeat(10_000),
      },
      "google",
    );
    expect(formatted.startsWith("// file: src/lib/auth.ts\n// symbol: requireServerSession\n")).toBe(
      true,
    );
    expect(formatted.length).toBe(6_000);
  });

  it("times out slow embeddings requests with structured 504 EmbeddingsProviderError and sanitized logs", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const hangingFetch = vi.fn(
      () => new Promise<Response>(() => {}),
    ) as unknown as typeof fetch;

    const client = createEmbeddingsClient({
      fetchImpl: hangingFetch,
      timeoutMs: 25,
    });

    await expect(
      client.embedQuery({
        provider: "openai",
        apiKey: "sk-proj-timeout-embedding-secret",
        query: "find auth bug",
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof EmbeddingsProviderError &&
        err.status === 504 &&
        err.code === "timeout" &&
        err.timedOut === true &&
        !err.message.includes("sk-proj-timeout-embedding-secret"),
    );

    const logged = warnSpy.mock.calls.flat().join("\n");
    expect(logged).toContain("embeddings.timeout");
    expect(logged).not.toContain("sk-proj-timeout-embedding-secret");
    warnSpy.mockRestore();
  });
});
