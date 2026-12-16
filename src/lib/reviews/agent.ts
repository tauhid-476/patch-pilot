import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { APICallError, generateText, Output } from "ai";
import type { AiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { resolveActiveLlmConfig } from "@/lib/credentials/preferences-service";
import { providerDefinition, type LlmProvider } from "@/lib/credentials/providers";
import type { CredentialRepository } from "@/lib/credentials/repository";
import type { EmbeddingsClient } from "@/lib/embeddings/client";
import type { ChunkStore } from "@/lib/indexing/repository";
import type { StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import type { RepoStore } from "@/lib/repos/repository";
import { RepositoryNotFoundError } from "@/lib/repos/service";
import {
  buildReviewPrompt,
  retrieveContextForChangedFiles,
  type FileRagContext,
  type HybridSearchFn,
} from "./context";
import { calculateReviewUsageMetrics, type TokenUsageInput } from "./pricing";
import type {
  PrReviewRecord,
  ReviewFindingRecord,
  ReviewStore,
} from "./repository";
import {
  partitionFindings,
  validateReviewOutput,
  ReviewOutputSchema,
  type ReviewOutput,
} from "./review-schema";

const LLM_TIMEOUT_MS = 60_000;

export const REVIEW_SYSTEM_PROMPT = [
  "You are PatchPilot, an expert principal security and software engineer conducting an automated pull request review.",
  "Focus strictly on real bugs, security vulnerabilities, race conditions, data integrity hazards, performance regressions, and significant architectural defects.",
  "Never emit low-value formatting, naming, or stylistic nitpicks unless you flag them with `isNitpick: true` and low confidence.",
  "Reference exact repository-relative `filePath` and 1-based `startLine`/`endLine` numbers from the diff.",
  "When a fix is clear and localized, provide a concrete `suggestedPatch`; otherwise set `suggestedPatch` to null.",
].join(" ");

export class MissingLlmKeyError extends Error {
  readonly provider: LlmProvider;
  readonly model: string;

  constructor(provider: LlmProvider, model: string) {
    const label = providerDefinition(provider).label;
    super(
      `Missing ${label} API key for ${model}. Add your ${label} key in Settings to run AI reviews.`,
    );
    this.name = "MissingLlmKeyError";
    this.provider = provider;
    this.model = model;
  }
}

export class LlmProviderKeyError extends Error {
  readonly provider: LlmProvider;
  readonly status: number;

  constructor(provider: LlmProvider, status: number) {
    const label = providerDefinition(provider).label;
    super(
      `${label} rejected the configured API key (HTTP ${status}). Update or validate your key in Settings.`,
    );
    this.name = "LlmProviderKeyError";
    this.provider = provider;
    this.status = status;
  }
}

export class ReviewNotFoundError extends Error {
  constructor(reviewId: string) {
    super(`PR review ${reviewId} was not found.`);
    this.name = "ReviewNotFoundError";
  }
}

export type GenerateStructuredReviewInput = {
  provider: LlmProvider;
  model: string;
  apiKey: string;
  system: string;
  prompt: string;
};

export type GenerateStructuredReviewResult = {
  output: ReviewOutput;
  usage: TokenUsageInput;
};

export type GenerateStructuredReviewFn = (
  input: GenerateStructuredReviewInput,
) => Promise<GenerateStructuredReviewResult>;

export type ReviewAgentDeps = {
  repoStore: Pick<RepoStore, "findRepositoryById">;
  reviewStore: Pick<
    ReviewStore,
    | "findById"
    | "markReviewRunning"
    | "completeReviewWithFindings"
    | "failReview"
  >;
  chunkStore: ChunkStore;
  credRepo: CredentialRepository;
  prefRepo: AiPreferencesRepository;
  embeddingsClient: EmbeddingsClient;
  hybridSearch?: HybridSearchFn;
  generateStructuredReview?: GenerateStructuredReviewFn;
  now?: () => number;
};

export type RunReviewAgentInput = {
  reviewId: string;
  userId: string;
  allowPlatformFallback?: boolean;
  minConfidence?: number;
};

export type RunReviewAgentResult = {
  status: "completed";
  review: PrReviewRecord;
  findings: ReviewFindingRecord[];
  filteredCount: number;
  contextFilesQueried: number;
  llmProvider: LlmProvider;
  llmModel: string;
};

export function createLanguageModel(
  provider: LlmProvider,
  model: string,
  apiKey: string,
) {
  switch (provider) {
    case "openai":
      return createOpenAI({ apiKey })(model);
    case "anthropic":
      return createAnthropic({ apiKey })(model);
    case "google":
      return createGoogleGenerativeAI({ apiKey })(model);
  }
}

export function isAuthStatusError(
  provider: LlmProvider,
  statusCode: number,
): boolean {
  return (
    statusCode === 401 ||
    statusCode === 403 ||
    (provider === "google" && statusCode === 400)
  );
}

/**
 * Default AI SDK v7 structured-output generator using `generateText` +
 * `Output.object()` with the user's decrypted BYOK provider key.
 */
export async function defaultGenerateStructuredReview(
  input: GenerateStructuredReviewInput,
): Promise<GenerateStructuredReviewResult> {
  const model = createLanguageModel(input.provider, input.model, input.apiKey);
  const supportsTemperature = !input.model.startsWith("o");

  try {
    const result = await generateText({
      model,
      system: input.system,
      prompt: input.prompt,
      output: Output.object({
        schema: ReviewOutputSchema,
        name: "PullRequestReview",
        description:
          "Structured PR review summary and actionable findings list.",
      }),
      ...(supportsTemperature ? { temperature: 0.1 } : {}),
      timeout: LLM_TIMEOUT_MS,
      maxRetries: 2,
    });

    return {
      output: validateReviewOutput(result.output),
      usage: {
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalTokens: result.usage.totalTokens,
      },
    };
  } catch (error) {
    if (
      APICallError.isInstance(error) &&
      typeof error.statusCode === "number" &&
      isAuthStatusError(input.provider, error.statusCode)
    ) {
      throw new LlmProviderKeyError(input.provider, error.statusCode);
    }
    throw error;
  }
}

export function isPermanentReviewError(error: unknown): boolean {
  return (
    error instanceof MissingLlmKeyError ||
    error instanceof LlmProviderKeyError ||
    error instanceof ReviewNotFoundError ||
    error instanceof RepositoryNotFoundError
  );
}

function sanitizeErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return "AI review failed unexpectedly.";
}

function logReviewAgentEvent(
  level: "info" | "warn" | "error",
  event: string,
  meta: Record<string, unknown>,
): void {
  console[level](JSON.stringify({ event, ...meta }));
}

const inlineStepRunner: StepRunnerLike = {
  run: async (_id, fn) => fn(),
};

/**
 * Orchestrates RAG context retrieval per changed file, structured LLM review
 * generation using the user's BYOK key, nitpick filtering, and atomic
 * persistence of findings + usage/cost metrics.
 */
export async function executeReviewAgent(
  deps: ReviewAgentDeps,
  input: RunReviewAgentInput,
  options: {
    step?: StepRunnerLike;
    persistTransientFailure?: boolean;
  } = {},
): Promise<RunReviewAgentResult> {
  const step = options.step ?? inlineStepRunner;
  const now = deps.now ?? Date.now;

  const context = await step.run("load-review-and-start", async () => {
    const startedAt = now();
    const review = await deps.reviewStore.findById(input.reviewId);
    if (!review) {
      throw new ReviewNotFoundError(input.reviewId);
    }

    const repo = await deps.repoStore.findRepositoryById(
      input.userId,
      review.repoId,
    );
    if (!repo) {
      throw new RepositoryNotFoundError("Repository not found.");
    }

    await deps.reviewStore.markReviewRunning(review.id);

    return {
      review,
      repoFullName: `${repo.owner}/${repo.name}`,
      startedAt,
    };
  });

  try {
    const llmConfig = await step.run("resolve-llm-config", async () => {
      const resolved = await resolveActiveLlmConfig(
        deps.credRepo,
        deps.prefRepo,
        input.userId,
        { allowPlatformFallback: input.allowPlatformFallback },
      );

      if (!resolved.apiKey) {
        throw new MissingLlmKeyError(resolved.llmProvider, resolved.llmModel);
      }

      return {
        llmProvider: resolved.llmProvider,
        llmModel: resolved.llmModel,
        apiKey: resolved.apiKey,
      };
    });

    const reviewableFiles = context.review.changedFiles.filter(
      (file) => !file.isBinary && file.hunks.length > 0,
    );

    if (reviewableFiles.length === 0) {
      const emptyResult = await step.run(
        "complete-empty-diff-review",
        async () => {
          const durationMs = Math.max(0, Math.round(now() - context.startedAt));
          const persisted = await deps.reviewStore.completeReviewWithFindings({
            reviewId: context.review.id,
            summary: "No reviewable source code changes found in this pull request.",
            totalTokens: 0,
            estimatedCostUsd: "0.000000",
            durationMs,
            findings: [],
          });

          return {
            status: "completed" as const,
            review: persisted.review,
            findings: persisted.findings,
            filteredCount: 0,
            contextFilesQueried: 0,
            llmProvider: llmConfig.llmProvider,
            llmModel: llmConfig.llmModel,
          };
        },
      );

      return emptyResult;
    }

    const fileContexts: FileRagContext[] = await step.run(
      "retrieve-rag-context",
      async () =>
        retrieveContextForChangedFiles(
          {
            repoStore: deps.repoStore as Parameters<
              typeof retrieveContextForChangedFiles
            >[0]["repoStore"],
            chunkStore: deps.chunkStore,
            credRepo: deps.credRepo,
            prefRepo: deps.prefRepo,
            embeddingsClient: deps.embeddingsClient,
            allowPlatformFallback: input.allowPlatformFallback,
            hybridSearch: deps.hybridSearch,
          },
          {
            userId: input.userId,
            repoId: context.review.repoId,
            changedFiles: reviewableFiles,
          },
        ),
    );

    const generation = await step.run("run-llm-review", async () => {
      const prompt = buildReviewPrompt({
        repoFullName: context.repoFullName,
        prNumber: context.review.prNumber,
        prTitle: context.review.prTitle,
        baseBranch: context.review.baseBranch,
        headBranch: context.review.headBranch,
        changedFiles: context.review.changedFiles,
        fileContexts,
      });

      const generateFn =
        deps.generateStructuredReview ?? defaultGenerateStructuredReview;

      const generated = await generateFn({
        provider: llmConfig.llmProvider,
        model: llmConfig.llmModel,
        apiKey: llmConfig.apiKey,
        system: REVIEW_SYSTEM_PROMPT,
        prompt,
      });

      const validated = validateReviewOutput(generated.output);
      const { actionable, filtered } = partitionFindings(validated.findings, {
        minConfidence: input.minConfidence,
      });

      const metrics = calculateReviewUsageMetrics(
        llmConfig.llmProvider,
        llmConfig.llmModel,
        generated.usage,
      );

      return {
        summary: validated.summary,
        actionable,
        filteredCount: filtered.length,
        totalTokens: metrics.totalTokens,
        estimatedCostUsd: metrics.estimatedCostUsd,
      };
    });

    const persisted = await step.run("persist-review-findings", async () => {
      const durationMs = Math.max(0, Math.round(now() - context.startedAt));
      return deps.reviewStore.completeReviewWithFindings({
        reviewId: context.review.id,
        summary: generation.summary,
        totalTokens: generation.totalTokens,
        estimatedCostUsd: generation.estimatedCostUsd,
        durationMs,
        findings: generation.actionable.map((finding) => ({
          filePath: finding.filePath,
          startLine: finding.startLine,
          endLine: finding.endLine,
          severity: finding.severity,
          category: finding.category,
          title: finding.title,
          explanation: finding.explanation,
          proposedDiff: finding.proposedDiff,
        })),
      });
    });

    logReviewAgentEvent("info", "review.ai_completed", {
      reviewId: context.review.id,
      repoId: context.review.repoId,
      llmProvider: llmConfig.llmProvider,
      llmModel: llmConfig.llmModel,
      contextFilesQueried: fileContexts.length,
      persistedFindings: persisted.findings.length,
      filteredFindings: generation.filteredCount,
      totalTokens: generation.totalTokens,
      estimatedCostUsd: generation.estimatedCostUsd,
    });

    return {
      status: "completed",
      review: persisted.review,
      findings: persisted.findings,
      filteredCount: generation.filteredCount,
      contextFilesQueried: fileContexts.length,
      llmProvider: llmConfig.llmProvider,
      llmModel: llmConfig.llmModel,
    };
  } catch (error) {
    const durationMs = Math.max(0, Math.round(now() - context.startedAt));
    const permanent = isPermanentReviewError(error);

    if (permanent || options.persistTransientFailure !== false) {
      await deps.reviewStore.failReview({
        reviewId: context.review.id,
        errorMessage: sanitizeErrorMessage(error),
        durationMs,
      });
    }

    logReviewAgentEvent("warn", "review.ai_failed", {
      reviewId: context.review.id,
      repoId: context.review.repoId,
      permanent,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    throw error;
  }
}
