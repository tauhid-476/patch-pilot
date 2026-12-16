import { z } from "zod";
import type { FindingCategory, FindingSeverity } from "@/db/schema";

export const FINDING_SEVERITIES = [
  "critical",
  "high",
  "medium",
  "low",
] as const satisfies readonly FindingSeverity[];

export const FINDING_CATEGORIES = [
  "bug",
  "security",
  "performance",
  "architecture",
] as const satisfies readonly FindingCategory[];

export const DEFAULT_MIN_FINDING_CONFIDENCE = 0.7;

/**
 * JSON-Schema-safe Zod schema passed directly to AI SDK `Output.object()`.
 * Keep free of `.superRefine()` / `.transform()` so OpenAI, Anthropic, and
 * Google structured output converters all accept it uniformly.
 */
export const ReviewFindingSchema = z.object({
  filePath: z
    .string()
    .trim()
    .min(1)
    .describe("Repository-relative path of the file containing the issue."),
  startLine: z
    .number()
    .int()
    .min(1)
    .describe("1-based starting line number in the new version of the file."),
  endLine: z
    .number()
    .int()
    .min(1)
    .describe("1-based ending line number (>= startLine)."),
  severity: z
    .enum(FINDING_SEVERITIES)
    .describe("Impact severity: critical, high, medium, or low."),
  category: z
    .enum(FINDING_CATEGORIES)
    .describe("Issue category: bug, security, performance, or architecture."),
  title: z
    .string()
    .trim()
    .min(1)
    .describe("Concise, actionable summary of the defect."),
  explanation: z
    .string()
    .trim()
    .min(1)
    .describe(
      "Concrete technical explanation referencing symbols, callers, or failure mode.",
    ),
  suggestedPatch: z
    .string()
    .nullable()
    .describe(
      "Optional unified diff or replacement snippet fixing the issue, or null if not applicable.",
    ),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe("Confidence score in [0, 1] that this is a real, non-trivial defect."),
  isNitpick: z
    .boolean()
    .describe(
      "True when the observation is purely stylistic, formatting, naming preference, or minor nitpick.",
    ),
});

export const ReviewOutputSchema = z.object({
  summary: z
    .string()
    .trim()
    .min(1)
    .describe("High-level technical overview of the pull request changes."),
  findings: z
    .array(ReviewFindingSchema)
    .describe("List of candidate findings discovered in the PR."),
});

/**
 * Strict schema with cross-field line-range invariants for runtime/test
 * validation of review payloads.
 */
export const StrictReviewFindingSchema = ReviewFindingSchema.superRefine(
  (finding, ctx) => {
    if (finding.endLine < finding.startLine) {
      ctx.addIssue({
        code: "custom",
        path: ["endLine"],
        message: "endLine must be greater than or equal to startLine.",
      });
    }
  },
);

export const StrictReviewOutputSchema = z.object({
  summary: ReviewOutputSchema.shape.summary,
  findings: z.array(StrictReviewFindingSchema),
});

export type ReviewFindingCandidate = z.infer<typeof ReviewFindingSchema>;
export type ReviewOutput = z.infer<typeof ReviewOutputSchema>;

export type ActionableFinding = {
  filePath: string;
  startLine: number;
  endLine: number;
  severity: FindingSeverity;
  category: FindingCategory;
  title: string;
  explanation: string;
  proposedDiff: string | null;
  confidence: number;
};

export type FilteredFindingReason =
  | "marked_nitpick"
  | "low_confidence"
  | "cosmetic_nitpick"
  | "duplicate";

export type FilteredFinding = {
  finding: ReviewFindingCandidate;
  reason: FilteredFindingReason;
};

export type FilterFindingsOptions = {
  minConfidence?: number;
};

const EXPLICIT_NIT_PREFIX_RE =
  /^(?:\[?\s*(?:nit|nitpick|minor\s+style|style\s+nit|formatting|cosmetic)\s*\]?)\s*[:-]?\s*/i;

const COSMETIC_PHRASES_RE =
  /\b(?:trailing whitespace|missing trailing comma|alphabetical order|naming preference|style preference|formatting only|cosmetic change|minor readability|consider renaming|prefer const over let|missing jsdoc|missing docstring)\b/i;

function isCosmeticNitpick(finding: ReviewFindingCandidate): boolean {
  if (EXPLICIT_NIT_PREFIX_RE.test(finding.title.trim())) {
    return true;
  }

  if (finding.severity === "low" || finding.severity === "medium") {
    if (EXPLICIT_NIT_PREFIX_RE.test(finding.explanation.trim())) {
      return true;
    }
    if (
      finding.severity === "low" &&
      (COSMETIC_PHRASES_RE.test(finding.title) ||
        COSMETIC_PHRASES_RE.test(finding.explanation))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Validates raw output against the strict Zod review schema (including
 * `endLine >= startLine`).
 */
export function validateReviewOutput(raw: unknown): ReviewOutput {
  return StrictReviewOutputSchema.parse(raw);
}

/**
 * Partitions candidate LLM findings into actionable findings ready for
 * persistence and filtered low-confidence/nitpick entries.
 */
export function partitionFindings(
  findings: readonly ReviewFindingCandidate[],
  options: FilterFindingsOptions = {},
): {
  actionable: ActionableFinding[];
  filtered: FilteredFinding[];
} {
  const minConfidence = options.minConfidence ?? DEFAULT_MIN_FINDING_CONFIDENCE;
  const actionable: ActionableFinding[] = [];
  const filtered: FilteredFinding[] = [];
  const seen = new Set<string>();

  for (const candidate of findings) {
    if (candidate.isNitpick) {
      filtered.push({ finding: candidate, reason: "marked_nitpick" });
      continue;
    }

    if (candidate.confidence < minConfidence) {
      filtered.push({ finding: candidate, reason: "low_confidence" });
      continue;
    }

    if (isCosmeticNitpick(candidate)) {
      filtered.push({ finding: candidate, reason: "cosmetic_nitpick" });
      continue;
    }

    const filePath = candidate.filePath.trim();
    const startLine = Math.max(1, Math.trunc(candidate.startLine));
    const endLine = Math.max(startLine, Math.trunc(candidate.endLine));
    const title = candidate.title.trim();
    const explanation = candidate.explanation.trim();
    const proposedDiff = candidate.suggestedPatch?.trim()
      ? candidate.suggestedPatch.trim()
      : null;

    const dedupeKey = `${filePath}:${startLine}:${endLine}:${title.toLowerCase()}`;
    if (seen.has(dedupeKey)) {
      filtered.push({ finding: candidate, reason: "duplicate" });
      continue;
    }
    seen.add(dedupeKey);

    actionable.push({
      filePath,
      startLine,
      endLine,
      severity: candidate.severity,
      category: candidate.category,
      title,
      explanation,
      proposedDiff,
      confidence: candidate.confidence,
    });
  }

  return { actionable, filtered };
}

/**
 * Convenience wrapper returning only actionable findings to persist.
 */
export function filterActionableFindings(
  findings: readonly ReviewFindingCandidate[],
  options: FilterFindingsOptions = {},
): ActionableFinding[] {
  return partitionFindings(findings, options).actionable;
}
