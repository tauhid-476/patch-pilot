import { logEvent } from "@/lib/logging";
import { isTimeoutError, withTimeout } from "@/lib/resilience";
import { providerDefinition, type CredentialProvider } from "./providers";

export type CredentialValidation = {
  valid: boolean;
  message: string;
  checkedAt: Date;
};

export type ValidateCredentialDeps = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => Date;
};

const DEFAULT_TIMEOUT_MS = 8_000;

/** Model used for the lightweight Google AI validation request. */
export const GEMINI_VALIDATION_MODEL = "gemini-3.6-flash";

type ProviderRequest = {
  url: string;
  init: RequestInit;
};

function buildRequest(
  provider: CredentialProvider,
  apiKey: string,
): ProviderRequest {
  switch (provider) {
    case "openai":
      return {
        url: "https://api.openai.com/v1/models",
        init: {
          method: "GET",
          headers: { authorization: `Bearer ${apiKey}` },
        },
      };
    case "anthropic":
      return {
        url: "https://api.anthropic.com/v1/models",
        init: {
          method: "GET",
          headers: {
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
        },
      };
    case "google":
      // Lightweight token-count request against the configured Gemini model.
      // Responds in ~130ms without inference spend or thinking latency, and
      // keeps the key in a header so it never ends up in request logs.
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_VALIDATION_MODEL}:countTokens`,
        init: {
          method: "POST",
          headers: {
            "x-goog-api-key": apiKey,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: "ok" }] }],
          }),
        },
      };
    case "embeddings":
      return {
        url: "https://api.openai.com/v1/embeddings",
        init: {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: "text-embedding-3-small",
            input: "patchpilot-credential-check",
          }),
        },
      };
    case "e2b":
      return {
        url: "https://api.e2b.dev/sandboxes",
        init: {
          method: "GET",
          headers: { "X-API-KEY": apiKey },
        },
      };
  }
}

/**
 * Performs a real, lightweight provider call to prove a key works. Responses
 * are reduced to a status and a safe message: the key, raw response bodies and
 * network error text are never echoed back.
 */
export async function validateCredential(
  provider: CredentialProvider,
  apiKey: string,
  deps: ValidateCredentialDeps = {},
): Promise<CredentialValidation> {
  const now = deps.now ?? (() => new Date());
  const definition = providerDefinition(provider);
  const trimmed = apiKey.trim();

  if (!trimmed) {
    return {
      valid: false,
      message: `Enter a ${definition.label} key to validate.`,
      checkedAt: now(),
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const request = buildRequest(provider, trimmed);

  try {
    const response = await withTimeout(
      "validate_credential",
      provider,
      timeoutMs,
      (signal) =>
        fetchImpl(request.url, {
          ...request.init,
          signal,
          cache: "no-store",
        }),
    );

    if (response.ok) {
      return {
        valid: true,
        message: `${definition.label} key is valid.`,
        checkedAt: now(),
      };
    }

    if (response.status === 429) {
      return {
        valid: false,
        message: `${definition.label} is rate limiting requests (HTTP 429), so this key could not be confirmed. Try again shortly.`,
        checkedAt: now(),
      };
    }

    if (
      response.status === 401 ||
      response.status === 403 ||
      (provider === "google" && response.status === 400)
    ) {
      return {
        valid: false,
        message: `${definition.label} rejected this key (HTTP ${response.status}).`,
        checkedAt: now(),
      };
    }

    logEvent("warn", "credential.validation_provider_error", {
      provider,
      status: response.status,
    });

    return {
      valid: false,
      message: `${definition.label} validation failed (HTTP ${response.status}).`,
      checkedAt: now(),
    };
  } catch (error) {
    const timedOut = isTimeoutError(error);
    logEvent(
      "warn",
      timedOut
        ? "credential.validation_timeout"
        : "credential.validation_unreachable",
      {
        provider,
        ...(timedOut ? { timeoutMs, status: 504 } : {}),
      },
      [trimmed],
    );

    return {
      valid: false,
      message: timedOut
        ? `${definition.label} validation timed out after ${timeoutMs}ms. Check your network and retry.`
        : `Could not reach ${definition.label} to validate this key. Check the key and your network, then retry.`,
      checkedAt: now(),
    };
  }
}
