import type { LlmProvider } from "@/lib/credentials/providers";

type ModelPricing = {
  /** USD per 1,000,000 input tokens. */
  inputPerMillion: number;
  /** USD per 1,000,000 output tokens. */
  outputPerMillion: number;
};

const MODEL_PRICING: Record<string, ModelPricing> = {
  // OpenAI
  "gpt-4.1": { inputPerMillion: 2.0, outputPerMillion: 8.0 },
  "gpt-4.1-mini": { inputPerMillion: 0.4, outputPerMillion: 1.6 },
  "gpt-4o": { inputPerMillion: 2.5, outputPerMillion: 10.0 },
  "o4-mini": { inputPerMillion: 1.1, outputPerMillion: 4.4 },
  // Anthropic
  "claude-sonnet-4-6": { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  "claude-opus-4-6": { inputPerMillion: 15.0, outputPerMillion: 75.0 },
  "claude-haiku-4-5": { inputPerMillion: 0.8, outputPerMillion: 4.0 },
  // Google
  "gemini-3.6-flash": { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  "gemini-2.5-pro": { inputPerMillion: 1.25, outputPerMillion: 10.0 },
  "gemini-2.5-flash": { inputPerMillion: 0.15, outputPerMillion: 0.6 },
};

const PROVIDER_FALLBACK_PRICING: Record<LlmProvider, ModelPricing> = {
  openai: { inputPerMillion: 2.0, outputPerMillion: 8.0 },
  anthropic: { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  google: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
};

export type TokenUsageInput = {
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
};

export type ComputedUsageMetrics = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: string;
};

export function getModelPricing(
  provider: LlmProvider,
  model: string,
): ModelPricing {
  return MODEL_PRICING[model] ?? PROVIDER_FALLBACK_PRICING[provider];
}

function nonNegativeInt(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.round(value);
}

/**
 * Computes normalized token counts and a 6-decimal USD cost string suitable
 * for `pr_reviews.estimated_cost_usd` (`numeric(12, 6)`).
 */
export function calculateReviewUsageMetrics(
  provider: LlmProvider,
  model: string,
  usage: TokenUsageInput | null | undefined,
): ComputedUsageMetrics {
  const inputTokens = nonNegativeInt(usage?.inputTokens);
  const outputTokens = nonNegativeInt(usage?.outputTokens);
  const rawTotal = nonNegativeInt(usage?.totalTokens);
  const totalTokens = rawTotal > 0 ? rawTotal : inputTokens + outputTokens;

  const pricing = getModelPricing(provider, model);

  let costUsd: number;
  if (inputTokens > 0 || outputTokens > 0) {
    costUsd =
      (inputTokens * pricing.inputPerMillion +
        outputTokens * pricing.outputPerMillion) /
      1_000_000;
  } else if (totalTokens > 0) {
    // Fallback when a provider only reports total tokens: assume 75% prompt / 25% output.
    const blended =
      pricing.inputPerMillion * 0.75 + pricing.outputPerMillion * 0.25;
    costUsd = (totalTokens * blended) / 1_000_000;
  } else {
    costUsd = 0;
  }

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd: costUsd.toFixed(6),
  };
}
