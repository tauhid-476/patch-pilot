import {
  EMBEDDING_DIMENSIONS,
  getDefaultEmbeddingModel,
  getEmbeddingSpec,
  type EmbeddingProvider,
} from "@/lib/credentials/providers";
import { logEvent } from "@/lib/logging";
import { isTimeoutError, withTimeout } from "@/lib/resilience";

export const EMBEDDINGS_TIMEOUT_MS = 20_000;
const DEFAULT_TIMEOUT_MS = EMBEDDINGS_TIMEOUT_MS;
const OPENAI_BATCH_SIZE = 64;
const GOOGLE_BATCH_SIZE = 50;

export const MAX_EMBEDDING_CHARS_BY_PROVIDER: Record<EmbeddingProvider, number> =
  {
    openai: 16_000,
    google: 6_000,
  };

export class EmbeddingsConfigurationError extends Error {
  readonly code = "configuration" as const;

  constructor(message: string) {
    super(message);
    this.name = "EmbeddingsConfigurationError";
  }
}

export class EmbeddingsKeyError extends Error {
  readonly status: number;
  readonly code = "auth" as const;

  constructor(message: string, status = 422) {
    super(message);
    this.name = "EmbeddingsKeyError";
    this.status = status;
  }
}

export type EmbeddingsErrorCode =
  | "timeout"
  | "rate_limit"
  | "network_error"
  | "invalid_response"
  | "provider_error";

export class EmbeddingsProviderError extends Error {
  readonly status: number;
  readonly code: EmbeddingsErrorCode;
  readonly timedOut: boolean;

  constructor(
    message: string,
    status = 502,
    options: { code?: EmbeddingsErrorCode } = {},
  ) {
    super(message);
    this.name = "EmbeddingsProviderError";
    this.status = status;
    this.code =
      options.code ??
      (status === 504
        ? "timeout"
        : status === 429
          ? "rate_limit"
          : "provider_error");
    this.timedOut = this.code === "timeout";
  }
}

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export type EmbedTextsInput = {
  provider: EmbeddingProvider;
  apiKey: string;
  texts: string[];
  taskType?: EmbeddingTaskType;
};

export type EmbeddingsClient = {
  embedTexts(input: EmbedTextsInput): Promise<number[][]>;
  embedQuery(input: {
    provider: EmbeddingProvider;
    apiKey: string;
    query: string;
  }): Promise<number[]>;
};

export type EmbeddingsClientDeps = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export function missingEmbeddingsKeyMessage(
  provider: EmbeddingProvider,
): string {
  if (provider === "google") {
    return "Missing Google AI Studio key for gemini-embedding-001 embeddings. Add your Google AI key in Settings.";
  }
  return "Missing OpenAI Embeddings key for text-embedding-3-small. Add one in Settings (or click Reuse OpenAI key).";
}

export function formatChunkForEmbedding(
  chunk: {
    filePath: string;
    symbolName: string | null;
    content: string;
  },
  provider: EmbeddingProvider,
): string {
  const header = chunk.symbolName
    ? `// file: ${chunk.filePath}\n// symbol: ${chunk.symbolName}\n`
    : `// file: ${chunk.filePath}\n`;
  const combined = `${header}${chunk.content}`;
  const maxChars = MAX_EMBEDDING_CHARS_BY_PROVIDER[provider];
  return combined.length > maxChars ? combined.slice(0, maxChars) : combined;
}

function assertValidVector(
  raw: unknown,
  provider: EmbeddingProvider,
): number[] {
  if (!Array.isArray(raw) || raw.length !== EMBEDDING_DIMENSIONS) {
    const received = Array.isArray(raw) ? raw.length : typeof raw;
    throw new EmbeddingsProviderError(
      `${getEmbeddingSpec(provider).providerLabel} returned unexpected embedding dimensions (${String(received)}, expected ${EMBEDDING_DIMENSIONS}).`,
      502,
    );
  }

  for (let i = 0; i < raw.length; i += 1) {
    if (typeof raw[i] !== "number" || !Number.isFinite(raw[i])) {
      throw new EmbeddingsProviderError(
        `${getEmbeddingSpec(provider).providerLabel} returned a non-finite embedding value.`,
        502,
      );
    }
  }

  return raw as number[];
}

function logEmbeddingWarning(
  event: string,
  provider: EmbeddingProvider,
  meta: Record<string, unknown> = {},
) {
  logEvent("warn", event, {
    provider,
    ...meta,
  });
}

function mapHttpError(
  provider: EmbeddingProvider,
  status: number,
): EmbeddingsKeyError | EmbeddingsProviderError {
  const spec = getEmbeddingSpec(provider);

  if (
    status === 401 ||
    status === 403 ||
    (provider === "google" && status === 400)
  ) {
    logEmbeddingWarning("embeddings.auth_error", provider, {
      status,
      code: "auth",
    });
    return new EmbeddingsKeyError(
      `${spec.providerLabel} rejected your embeddings key (HTTP ${status}). Update or test the key in Settings.`,
      422,
    );
  }

  if (status === 429) {
    logEmbeddingWarning("embeddings.rate_limited", provider, {
      status,
      code: "rate_limit",
    });
    return new EmbeddingsProviderError(
      `${spec.providerLabel} embeddings rate limit reached (HTTP 429). Retry in a moment.`,
      429,
      { code: "rate_limit" },
    );
  }

  logEmbeddingWarning("embeddings.provider_error", provider, {
    status,
    code: "provider_error",
  });
  return new EmbeddingsProviderError(
    `${spec.providerLabel} embeddings request failed (HTTP ${status}).`,
    502,
    { code: "provider_error" },
  );
}

async function postJson(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  provider: EmbeddingProvider,
  timeoutMs: number,
): Promise<unknown> {
  let response: Response;
  try {
    response = await withTimeout(
      "embeddings",
      provider,
      timeoutMs,
      (signal) =>
        fetchImpl(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...headers,
          },
          body: JSON.stringify(body),
          signal,
          cache: "no-store",
        }),
    );
  } catch (error) {
    if (isTimeoutError(error)) {
      logEmbeddingWarning("embeddings.timeout", provider, {
        status: 504,
        code: "timeout",
        timeoutMs,
      });
      throw new EmbeddingsProviderError(
        `${getEmbeddingSpec(provider).providerLabel} embeddings request timed out after ${timeoutMs}ms. Retry in a moment.`,
        504,
        { code: "timeout" },
      );
    }

    logEmbeddingWarning("embeddings.network_error", provider, {
      status: 502,
      code: "network_error",
    });
    throw new EmbeddingsProviderError(
      `Could not reach ${getEmbeddingSpec(provider).providerLabel} to generate embeddings. Check your network and retry.`,
      502,
      { code: "network_error" },
    );
  }

  if (!response.ok) {
    throw mapHttpError(provider, response.status);
  }

  try {
    return await response.json();
  } catch {
    logEmbeddingWarning("embeddings.invalid_json", provider, {
      status: 502,
      code: "invalid_response",
    });
    throw new EmbeddingsProviderError(
      `${getEmbeddingSpec(provider).providerLabel} returned an invalid embeddings response.`,
      502,
      { code: "invalid_response" },
    );
  }
}

async function embedOpenAiBatch(
  fetchImpl: typeof fetch,
  apiKey: string,
  batch: string[],
  timeoutMs: number,
): Promise<number[][]> {
  const payload = await postJson(
    fetchImpl,
    "https://api.openai.com/v1/embeddings",
    { authorization: `Bearer ${apiKey}` },
    {
      model: getDefaultEmbeddingModel("openai"),
      input: batch,
      dimensions: EMBEDDING_DIMENSIONS,
    },
    "openai",
    timeoutMs,
  );

  if (
    !payload ||
    typeof payload !== "object" ||
    !("data" in payload) ||
    !Array.isArray(payload.data)
  ) {
    throw new EmbeddingsProviderError(
      "OpenAI returned an unexpected embeddings payload.",
      502,
    );
  }

  const items = [...(payload.data as Array<{ index?: number; embedding?: unknown }>)];
  items.sort((left, right) => (left.index ?? 0) - (right.index ?? 0));

  if (items.length !== batch.length) {
    throw new EmbeddingsProviderError(
      `OpenAI returned ${items.length} embeddings for ${batch.length} inputs.`,
      502,
    );
  }

  return items.map((item) => assertValidVector(item.embedding, "openai"));
}

async function embedGoogleBatch(
  fetchImpl: typeof fetch,
  apiKey: string,
  batch: string[],
  taskType: EmbeddingTaskType,
  timeoutMs: number,
): Promise<number[][]> {
  const modelId = getDefaultEmbeddingModel("google");
  const modelResource = `models/${modelId}`;

  if (batch.length === 1) {
    const payload = await postJson(
      fetchImpl,
      `https://generativelanguage.googleapis.com/v1beta/${modelResource}:embedContent`,
      { "x-goog-api-key": apiKey },
      {
        model: modelResource,
        content: { parts: [{ text: batch[0] }] },
        taskType,
        outputDimensionality: EMBEDDING_DIMENSIONS,
      },
      "google",
      timeoutMs,
    );

    const embedding =
      payload &&
      typeof payload === "object" &&
      "embedding" in payload &&
      payload.embedding &&
      typeof payload.embedding === "object" &&
      "values" in payload.embedding
        ? payload.embedding.values
        : undefined;

    return [assertValidVector(embedding, "google")];
  }

  const payload = await postJson(
    fetchImpl,
    `https://generativelanguage.googleapis.com/v1beta/${modelResource}:batchEmbedContents`,
    { "x-goog-api-key": apiKey },
    {
      requests: batch.map((text) => ({
        model: modelResource,
        content: { parts: [{ text }] },
        taskType,
        outputDimensionality: EMBEDDING_DIMENSIONS,
      })),
    },
    "google",
    timeoutMs,
  );

  if (
    !payload ||
    typeof payload !== "object" ||
    !("embeddings" in payload) ||
    !Array.isArray(payload.embeddings)
  ) {
    throw new EmbeddingsProviderError(
      "Google AI returned an unexpected batch embeddings payload.",
      502,
    );
  }

  const items = payload.embeddings as Array<{ values?: unknown }>;
  if (items.length !== batch.length) {
    throw new EmbeddingsProviderError(
      `Google AI returned ${items.length} embeddings for ${batch.length} inputs.`,
      502,
    );
  }

  return items.map((item) => assertValidVector(item.values, "google"));
}

export function createEmbeddingsClient(
  deps: EmbeddingsClientDeps = {},
): EmbeddingsClient {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async embedTexts(input) {
      const apiKey = input.apiKey.trim();
      if (!apiKey) {
        throw new EmbeddingsConfigurationError(
          missingEmbeddingsKeyMessage(input.provider),
        );
      }

      if (input.texts.length === 0) {
        return [];
      }

      const taskType = input.taskType ?? "RETRIEVAL_DOCUMENT";
      const batchSize =
        input.provider === "google" ? GOOGLE_BATCH_SIZE : OPENAI_BATCH_SIZE;
      const maxChars = MAX_EMBEDDING_CHARS_BY_PROVIDER[input.provider];
      const vectors: number[][] = [];

      for (let i = 0; i < input.texts.length; i += batchSize) {
        const batch = input.texts.slice(i, i + batchSize).map((text) => {
          const normalized = text.trim() || " ";
          return normalized.length > maxChars
            ? normalized.slice(0, maxChars)
            : normalized;
        });

        const batchVectors =
          input.provider === "google"
            ? await embedGoogleBatch(
                fetchImpl,
                apiKey,
                batch,
                taskType,
                timeoutMs,
              )
            : await embedOpenAiBatch(fetchImpl, apiKey, batch, timeoutMs);

        vectors.push(...batchVectors);
      }

      return vectors;
    },

    async embedQuery(input) {
      const [vector] = await this.embedTexts({
        provider: input.provider,
        apiKey: input.apiKey,
        texts: [input.query],
        taskType: "RETRIEVAL_QUERY",
      });
      if (!vector) {
        throw new EmbeddingsProviderError(
          "Embeddings provider returned an empty query vector.",
          502,
        );
      }
      return vector;
    },
  };
}

export function getEmbeddingsClient(): EmbeddingsClient {
  return createEmbeddingsClient();
}
