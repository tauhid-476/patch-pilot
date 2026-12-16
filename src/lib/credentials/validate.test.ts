import { describe, expect, it, vi } from "vitest";
import { CREDENTIAL_PROVIDERS } from "./providers";
import { validateCredential, GEMINI_VALIDATION_MODEL } from "./validate";

type FetchCall = {
  url: string;
  init: RequestInit;
};

function fakeFetch(
  calls: FetchCall[],
  response: () => Response | Promise<Response> = () =>
    new Response(null, { status: 200 }),
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return response();
  }) as unknown as typeof fetch;
}

function header(init: RequestInit, name: string): string | null {
  const headers = init.headers as Record<string, string> | undefined;
  return headers?.[name] ?? null;
}

const API_KEY = "sk-test-abcdefSECRET";

describe("provider catalog", () => {
  it("covers every BYOK provider in the ticket", () => {
    expect(CREDENTIAL_PROVIDERS).toEqual([
      "openai",
      "anthropic",
      "google",
      "embeddings",
      "e2b",
    ]);
  });
});

describe("validateCredential", () => {
  it("checks OpenAI with the models endpoint and a bearer token", async () => {
    const calls: FetchCall[] = [];
    const result = await validateCredential("openai", API_KEY, {
      fetchImpl: fakeFetch(calls),
    });

    expect(result.valid).toBe(true);
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/models");
    expect(header(calls[0]!.init, "authorization")).toBe(`Bearer ${API_KEY}`);
  });

  it("checks Anthropic with the models endpoint and x-api-key", async () => {
    const calls: FetchCall[] = [];
    const result = await validateCredential("anthropic", API_KEY, {
      fetchImpl: fakeFetch(calls),
    });

    expect(result.valid).toBe(true);
    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/models");
    expect(header(calls[0]!.init, "x-api-key")).toBe(API_KEY);
    expect(header(calls[0]!.init, "anthropic-version")).toBe("2023-06-01");
  });

  it("keeps the Google key in a header instead of the URL", async () => {
    const calls: FetchCall[] = [];
    const result = await validateCredential("google", API_KEY, {
      fetchImpl: fakeFetch(calls),
    });

    expect(result.valid).toBe(true);
    expect(calls[0]?.url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_VALIDATION_MODEL}:countTokens`,
    );
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.url).not.toContain(API_KEY);
    expect(header(calls[0]!.init, "x-goog-api-key")).toBe(API_KEY);
    expect(String(calls[0]?.init.body)).toContain("contents");
  });

  it("treats Google HTTP 400 API_KEY_INVALID as a rejected key", async () => {
    const calls: FetchCall[] = [];
    const result = await validateCredential("google", API_KEY, {
      fetchImpl: fakeFetch(
        calls,
        () => new Response("API key not valid", { status: 400 }),
      ),
    });

    expect(result.valid).toBe(false);
    expect(result.message).toBe("Google AI rejected this key (HTTP 400).");
    expect(result.message).not.toContain(API_KEY);
  });

  it("checks embeddings with a real lightweight embedding request", async () => {
    const calls: FetchCall[] = [];
    const result = await validateCredential("embeddings", API_KEY, {
      fetchImpl: fakeFetch(calls),
    });

    expect(result.valid).toBe(true);
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/embeddings");
    expect(calls[0]?.init.method).toBe("POST");
    expect(header(calls[0]!.init, "authorization")).toBe(`Bearer ${API_KEY}`);
    expect(String(calls[0]?.init.body)).toContain("text-embedding-3-small");
  });

  it("checks E2B with the sandbox list endpoint and X-API-KEY", async () => {
    const calls: FetchCall[] = [];
    const result = await validateCredential("e2b", API_KEY, {
      fetchImpl: fakeFetch(calls),
    });

    expect(result.valid).toBe(true);
    expect(calls[0]?.url).toBe("https://api.e2b.dev/sandboxes");
    expect(header(calls[0]!.init, "X-API-KEY")).toBe(API_KEY);
  });

  it("marks a rejected key invalid without echoing the key", async () => {
    const calls: FetchCall[] = [];
    const result = await validateCredential("openai", API_KEY, {
      fetchImpl: fakeFetch(
        calls,
        () => new Response("invalid api key", { status: 401 }),
      ),
    });

    expect(result.valid).toBe(false);
    expect(result.message).toContain("401");
    expect(result.message).not.toContain(API_KEY);
  });

  it("does not treat rate limiting as proof that a key is valid", async () => {
    const calls: FetchCall[] = [];
    const result = await validateCredential("openai", API_KEY, {
      fetchImpl: fakeFetch(calls, () => new Response(null, { status: 429 })),
    });

    expect(result.valid).toBe(false);
    expect(result.message).toContain("429");
    expect(result.message).not.toContain(API_KEY);
  });

  it("fails closed and logs a sanitized event when the network fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = vi.fn(async () => {
      throw new Error(`socket hang up while sending ${API_KEY}`);
    }) as unknown as typeof fetch;

    const result = await validateCredential("openai", API_KEY, {
      fetchImpl: failing,
    });

    expect(result.valid).toBe(false);
    expect(result.message).not.toContain(API_KEY);
    expect(result.message).toContain("Could not reach OpenAI");
    expect(warn).toHaveBeenCalledTimes(1);

    const logged = JSON.stringify(warn.mock.calls[0]);
    expect(logged).toContain("credential.validation_unreachable");
    expect(logged).toContain("openai");
    expect(logged).not.toContain(API_KEY);
    warn.mockRestore();
  });

  it("aborts slow requests with a timeout signal", async () => {
    const calls: FetchCall[] = [];
    await validateCredential("openai", API_KEY, {
      fetchImpl: fakeFetch(calls),
      timeoutMs: 2_500,
    });

    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("fails closed with structured timeout logging when validation exceeds timeoutMs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const hangingFetch = vi.fn(
      () => new Promise<Response>(() => {}),
    ) as unknown as typeof fetch;

    const result = await validateCredential("openai", API_KEY, {
      fetchImpl: hangingFetch,
      timeoutMs: 25,
    });

    expect(result.valid).toBe(false);
    expect(result.message).toContain("timed out");
    expect(result.message).not.toContain(API_KEY);
    expect(warn).toHaveBeenCalledTimes(1);

    const logged = String(warn.mock.calls[0]?.[0]);
    const parsed = JSON.parse(logged) as Record<string, unknown>;
    expect(parsed.event).toBe("credential.validation_timeout");
    expect(parsed.status).toBe(504);
    expect(logged).not.toContain(API_KEY);
    warn.mockRestore();
  });

  it("rejects an empty key without making a request", async () => {
    const fetchImpl = fakeFetch([]);

    const result = await validateCredential("openai", "   ", { fetchImpl });

    expect(result.valid).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
