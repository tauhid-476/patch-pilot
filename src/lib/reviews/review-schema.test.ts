import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { calculateReviewUsageMetrics } from "./pricing";
import {
  filterActionableFindings,
  partitionFindings,
  ReviewOutputSchema,
  validateReviewOutput,
  type ReviewFindingCandidate,
} from "./review-schema";

function makeCandidate(
  overrides: Partial<ReviewFindingCandidate> = {},
): ReviewFindingCandidate {
  return {
    filePath: "src/lib/auth.ts",
    startLine: 18,
    endLine: 24,
    severity: "high",
    category: "security",
    title: "Session cookie check skips signature verification",
    explanation:
      "verifyToken returns early before checking the HMAC tag when cookie length matches.",
    suggestedPatch: "- if (raw.length === 32) return true;\n+ return verifyHmac(raw);",
    confidence: 0.92,
    isNitpick: false,
    ...overrides,
  };
}

describe("ReviewOutputSchema and validateReviewOutput", () => {
  it("accepts a valid structured review payload with summary and findings", () => {
    const parsed = validateReviewOutput({
      summary: "Fixes auth middleware; introduces one signature bypass bug.",
      findings: [
        makeCandidate(),
        makeCandidate({
          filePath: "src/lib/cache.ts",
          startLine: 40,
          endLine: 40,
          severity: "medium",
          category: "performance",
          title: "Unbounded in-memory map grows per request",
          explanation: "Entries are never evicted from requestCache.",
          suggestedPatch: null,
          confidence: 0.81,
          isNitpick: false,
        }),
      ],
    });

    expect(parsed.summary).toContain("signature bypass");
    expect(parsed.findings).toHaveLength(2);
    expect(parsed.findings[1]?.suggestedPatch).toBeNull();
  });

  it("rejects invalid severities, categories, confidence bounds, and inverted line ranges", () => {
    expect(() =>
      ReviewOutputSchema.parse({
        summary: "",
        findings: [],
      }),
    ).toThrow(ZodError);

    expect(() =>
      validateReviewOutput({
        summary: "Valid summary",
        findings: [makeCandidate({ severity: "urgent" as never })],
      }),
    ).toThrow(ZodError);

    expect(() =>
      validateReviewOutput({
        summary: "Valid summary",
        findings: [makeCandidate({ category: "style" as never })],
      }),
    ).toThrow(ZodError);

    expect(() =>
      validateReviewOutput({
        summary: "Valid summary",
        findings: [makeCandidate({ confidence: 1.4 })],
      }),
    ).toThrow(ZodError);

    expect(() =>
      validateReviewOutput({
        summary: "Valid summary",
        findings: [makeCandidate({ startLine: 30, endLine: 20 })],
      }),
    ).toThrow(ZodError);
  });
});

describe("nitpick and low-confidence filter", () => {
  it("filters out explicit nitpicks, low-confidence candidates, and cosmetic low-severity observations", () => {
    const actionableBug = makeCandidate({
      title: "Null dereference on empty webhook payload",
      severity: "critical",
      category: "bug",
      confidence: 0.95,
      isNitpick: false,
    });
    const actionableLow = makeCandidate({
      filePath: "src/lib/sql.ts",
      startLine: 10,
      endLine: 12,
      severity: "low",
      category: "performance",
      title: "Redundant array allocation inside hot loop",
      explanation: "Allocating a new Set on every iteration adds avoidable GC churn.",
      suggestedPatch: "   ",
      confidence: 0.85,
      isNitpick: false,
    });
    const flaggedNit = makeCandidate({
      title: "Rename variable `d` to `diff`",
      severity: "low",
      category: "architecture",
      confidence: 0.95,
      isNitpick: true,
    });
    const lowConfidence = makeCandidate({
      filePath: "src/lib/worker.ts",
      title: "Possible race condition on shutdown",
      severity: "medium",
      category: "bug",
      confidence: 0.52,
      isNitpick: false,
    });
    const cosmeticPrefix = makeCandidate({
      filePath: "src/lib/utils.ts",
      title: "Nit: prefer const over let",
      explanation: "Style preference only.",
      severity: "low",
      category: "architecture",
      confidence: 0.88,
      isNitpick: false,
    });
    const duplicate = makeCandidate({
      title: "Null dereference on empty webhook payload",
      severity: "critical",
      category: "bug",
      confidence: 0.91,
      isNitpick: false,
    });

    const { actionable, filtered } = partitionFindings([
      actionableBug,
      actionableLow,
      flaggedNit,
      lowConfidence,
      cosmeticPrefix,
      duplicate,
    ]);

    expect(actionable).toHaveLength(2);
    expect(actionable[0]?.title).toBe("Null dereference on empty webhook payload");
    expect(actionable[1]?.proposedDiff).toBeNull();

    expect(filtered.map((item) => item.reason)).toEqual([
      "marked_nitpick",
      "low_confidence",
      "cosmetic_nitpick",
      "duplicate",
    ]);

    expect(
      filterActionableFindings([flaggedNit, lowConfidence, cosmeticPrefix]),
    ).toEqual([]);
  });

  it("supports overriding the minimum confidence threshold", () => {
    const borderline = makeCandidate({ confidence: 0.65, isNitpick: false });
    expect(filterActionableFindings([borderline])).toHaveLength(0);
    expect(
      filterActionableFindings([borderline], { minConfidence: 0.6 }),
    ).toHaveLength(1);
  });
});

describe("calculateReviewUsageMetrics", () => {
  it("computes totalTokens and 6-decimal USD cost from input/output tokens", () => {
    const metrics = calculateReviewUsageMetrics("openai", "gpt-4.1", {
      inputTokens: 2000,
      outputTokens: 500,
      totalTokens: 2500,
    });

    // (2000 * 2.0 + 500 * 8.0) / 1_000_000 = 0.008000
    expect(metrics.totalTokens).toBe(2500);
    expect(metrics.estimatedCostUsd).toBe("0.008000");
  });

  it("handles missing split counts via totalTokens fallback", () => {
    const metrics = calculateReviewUsageMetrics("anthropic", "claude-sonnet-4-6", {
      totalTokens: 1000,
    });

    expect(metrics.totalTokens).toBe(1000);
    expect(Number.parseFloat(metrics.estimatedCostUsd)).toBeGreaterThan(0);
  });
});
