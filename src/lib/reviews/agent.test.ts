import { NonRetriableError } from "inngest";
import { describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/lib/credentials/crypto";
import type {
  AiPreferencesRecord,
  AiPreferencesRepository,
} from "@/lib/credentials/preferences-repository";
import {
  EMBEDDING_DIMENSIONS,
  type EmbeddingProvider,
  type LlmProvider,
} from "@/lib/credentials/providers";
import type {
  CredentialRecord,
  CredentialRepository,
} from "@/lib/credentials/repository";
import type { EmbeddingsClient } from "@/lib/embeddings/client";
import type {
  ChunkStore,
  FtsSearchHit,
  StoredCodeChunk,
  VectorSearchHit,
} from "@/lib/indexing/repository";
import { executeRunAiReview } from "@/lib/inngest/functions/run-ai-review";
import type { StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import {
  executeReviewAgent,
  MissingLlmKeyError,
  type GenerateStructuredReviewFn,
} from "./agent";
import type { ParsedDiffFile } from "./diff-parser";
import type {
  CompleteReviewInput,
  FailReviewInput,
  PrReviewRecord,
  ReviewFindingRecord,
} from "./repository";

const SAMPLE_CHANGED_FILES: ParsedDiffFile[] = [
  {
    oldPath: "src/api/login.ts",
    newPath: "src/api/login.ts",
    path: "src/api/login.ts",
    status: "modified",
    additions: 3,
    deletions: 1,
    isBinary: false,
    hunks: [
      {
        header: "@@ -10,4 +10,6 @@ export async function login(email: string) {",
        oldStart: 10,
        oldLines: 4,
        newStart: 10,
        newLines: 6,
        addedLineRange: { start: 11, end: 15 },
        removedLineRange: { start: 12, end: 12 },
        content: "-  return null;\n+  return createSession(email);",
        additions: 3,
        deletions: 1,
      },
    ],
  },
  {
    oldPath: "src/lib/session.ts",
    newPath: "src/lib/session.ts",
    path: "src/lib/session.ts",
    status: "modified",
    additions: 2,
    deletions: 0,
    isBinary: false,
    hunks: [
      {
        header: "@@ -22,2 +22,4 @@ export function createSession(email: string) {",
        oldStart: 22,
        oldLines: 2,
        newStart: 22,
        newLines: 4,
        addedLineRange: { start: 23, end: 24 },
        removedLineRange: null,
        content: "+  return { token: signCookie(email) };",
        additions: 2,
        deletions: 0,
      },
    ],
  },
  {
    oldPath: "public/logo.png",
    newPath: "public/logo.png",
    path: "public/logo.png",
    status: "added",
    additions: 0,
    deletions: 0,
    isBinary: true,
    hunks: [],
  },
];

function createAgentHarness(
  options: {
    llmProvider?: LlmProvider;
    llmModel?: string;
    llmKey?: string | null;
    embeddingsKey?: string | null;
    embeddingProvider?: EmbeddingProvider;
    changedFiles?: ParsedDiffFile[];
    vectorHits?: VectorSearchHit[];
    ftsHits?: FtsSearchHit[];
    totalChunks?: number;
    generateStructuredReview?: GenerateStructuredReviewFn;
  } = {},
) {
  process.env.CREDENTIALS_ENCRYPTION_KEY ??= "66".repeat(32);
  const userId = "user_1";
  const repoId = "22222222-2222-4222-8222-000000000001";
  const reviewId = "33333333-3333-4333-8333-000000000001";

  const repo: RepositoryRecord = {
    id: repoId,
    userId,
    installationId: 5001,
    githubRepoId: 4201,
    owner: "octocat",
    name: "patch-pilot",
    defaultBranch: "main",
    lastIndexedCommit: "commit-main",
    embeddingProvider: options.embeddingProvider ?? "openai",
    embeddingModel: "text-embedding-3-small",
    status: "indexed",
    chunkCount: options.totalChunks ?? 2,
    createdAt: new Date("2026-04-01T12:00:00.000Z"),
  };

  let review: PrReviewRecord = {
    id: reviewId,
    repoId,
    prNumber: 42,
    prTitle: "Update login session creation",
    commitSha: "sha-pr-42",
    deliveryId: "del-42",
    baseBranch: "main",
    headBranch: "feat/session",
    prUrl: "https://github.com/octocat/patch-pilot/pull/42",
    changedFiles: options.changedFiles ?? SAMPLE_CHANGED_FILES,
    status: "pending",
    summary: null,
    errorMessage: null,
    totalTokens: null,
    estimatedCostUsd: null,
    durationMs: null,
    createdAt: new Date("2026-04-03T10:00:00.000Z"),
  };

  const persistedFindings: ReviewFindingRecord[] = [];

  const repoStore: Pick<RepoStore, "findRepositoryById"> = {
    findRepositoryById: vi.fn(async (uid, rid) =>
      uid === userId && rid === repoId ? repo : null,
    ),
  };

  const reviewStore = {
    findById: vi.fn(async (id: string) => (id === review.id ? review : null)),
    markReviewRunning: vi.fn(async (id: string) => {
      if (id !== review.id) return null;
      review = { ...review, status: "running", errorMessage: null };
      return review;
    }),
    completeReviewWithFindings: vi.fn(async (input: CompleteReviewInput) => {
      persistedFindings.length = 0;
      input.findings.forEach((f, idx) => {
        persistedFindings.push({
          id: `44444444-4444-4444-8444-00000000000${idx + 1}`,
          reviewId: input.reviewId,
          filePath: f.filePath,
          startLine: f.startLine,
          endLine: f.endLine,
          severity: f.severity,
          category: f.category,
          title: f.title,
          explanation: f.explanation,
          proposedDiff: f.proposedDiff ?? null,
          verificationStatus: f.verificationStatus ?? "pending",
          sandboxLogs: null,
          attempts: 0,
        });
      });

      review = {
        ...review,
        status: "completed",
        summary: input.summary,
        errorMessage: null,
        totalTokens: input.totalTokens,
        estimatedCostUsd: input.estimatedCostUsd,
        durationMs: input.durationMs,
      };
      return { review, findings: [...persistedFindings] };
    }),
    failReview: vi.fn(async (input: FailReviewInput) => {
      if (input.reviewId !== review.id) return null;
      review = {
        ...review,
        status: "failed",
        errorMessage: input.errorMessage,
        durationMs: input.durationMs ?? review.durationMs,
      };
      return review;
    }),
  };

  const defaultChunk: StoredCodeChunk = {
    id: "chunk-sign-cookie",
    repoId,
    filePath: "src/lib/crypto.ts",
    fileHash: "h".repeat(64),
    symbolName: "signCookie",
    startLine: 1,
    endLine: 18,
    language: "typescript",
    content: "export function signCookie(email: string) { return email; }",
  };

  const chunkStore = {
    countChunksByRepo: vi.fn(async () => options.totalChunks ?? 2),
    countEmbeddedChunksByRepo: vi.fn(async () => options.totalChunks ?? 2),
    searchChunksByVector: vi.fn(
      async () =>
        options.vectorHits ?? [{ chunk: defaultChunk, cosineSimilarity: 0.9 }],
    ),
    searchChunksByFts: vi.fn(
      async () =>
        options.ftsHits ?? [{ chunk: defaultChunk, ftsScore: 0.72 }],
    ),
  } as unknown as ChunkStore;

  const llmProvider = options.llmProvider ?? "openai";
  const llmModel = options.llmModel ?? "gpt-4.1";
  const credMap = new Map<string, CredentialRecord>();

  if (options.llmKey !== null) {
    credMap.set(`${userId}:${llmProvider}`, {
      provider: llmProvider,
      encryptedValue: encryptSecret(
        options.llmKey ?? "sk-user-byok-llm-secret",
        undefined,
        `${userId}:${llmProvider}`,
      ),
      fingerprint: "fp-llm",
      hint: "cret",
      status: "valid",
      lastValidatedAt: new Date(),
      updatedAt: new Date(),
    });
  }

  if (options.embeddingsKey !== null) {
    credMap.set(`${userId}:embeddings`, {
      provider: "embeddings",
      encryptedValue: encryptSecret(
        options.embeddingsKey ?? "sk-user-byok-embed-secret",
        undefined,
        `${userId}:embeddings`,
      ),
      fingerprint: "fp-emb",
      hint: "cret",
      status: "valid",
      lastValidatedAt: new Date(),
      updatedAt: new Date(),
    });
  }

  const credRepo = {
    find: vi.fn(async (uid: string, slot: string) => {
      return credMap.get(`${uid}:${slot}`) ?? null;
    }),
  } as unknown as CredentialRepository;

  const prefRecord: AiPreferencesRecord = {
    llmProvider,
    llmModel,
    embeddingProvider: options.embeddingProvider ?? "openai",
    embeddingModel: "text-embedding-3-small",
    updatedAt: new Date(),
  };

  const prefRepo = {
    find: vi.fn(async (uid: string) => (uid === userId ? prefRecord : null)),
  } as unknown as AiPreferencesRepository;

  const embeddingsClient: EmbeddingsClient = {
    embedTexts: vi.fn(),
    embedQuery: vi.fn(async () =>
      Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.02),
    ),
  };

  let tick = 1000;
  const now = () => {
    tick += 125;
    return tick;
  };

  return {
    userId,
    repo,
    getReview: () => review,
    persistedFindings,
    repoStore,
    reviewStore,
    chunkStore,
    credRepo,
    prefRepo,
    embeddingsClient,
    now,
    generateStructuredReview:
      options.generateStructuredReview ??
      vi.fn(async () => ({
        output: {
          summary: "Updates login and session creation.",
          findings: [
            {
              filePath: "src/api/login.ts",
              startLine: 11,
              endLine: 15,
              severity: "high" as const,
              category: "security" as const,
              title: "Session created without validating email format",
              explanation:
                "login calls createSession(email) directly without checking allowlist or email verification.",
              suggestedPatch:
                "- return createSession(email);\n+ return createSession(normalizeEmail(email));",
              confidence: 0.91,
              isNitpick: false,
            },
            {
              filePath: "src/lib/session.ts",
              startLine: 23,
              endLine: 24,
              severity: "low" as const,
              category: "architecture" as const,
              title: "Nit: extract token object into named helper",
              explanation: "Minor readability preference.",
              suggestedPatch: null,
              confidence: 0.45,
              isNitpick: true,
            },
          ],
        },
        usage: {
          inputTokens: 1500,
          outputTokens: 300,
          totalTokens: 1800,
        },
      })),
  };
}

describe("executeReviewAgent", () => {
  it("retrieves hybrid-search context per changed file, uses BYOK LLM key, filters nitpicks, and persists findings + usage", async () => {
    const harness = createAgentHarness({
      llmProvider: "anthropic",
      llmModel: "claude-sonnet-4-6",
      llmKey: "sk-ant-byok-test-key",
    });

    const result = await executeReviewAgent(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        chunkStore: harness.chunkStore,
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        embeddingsClient: harness.embeddingsClient,
        generateStructuredReview: harness.generateStructuredReview,
        now: harness.now,
      },
      {
        reviewId: harness.getReview().id,
        userId: harness.userId,
      },
    );

    // Hybrid search runs once per non-binary changed file (2 TS files, skipping PNG binary).
    expect(harness.embeddingsClient.embedQuery).toHaveBeenCalledTimes(2);
    expect(harness.chunkStore.searchChunksByVector).toHaveBeenCalledTimes(2);
    expect(harness.chunkStore.searchChunksByFts).toHaveBeenCalledTimes(2);
    expect(result.contextFilesQueried).toBe(2);

    // LLM was called with the decrypted BYOK key and prompt containing RAG context.
    expect(harness.generateStructuredReview).toHaveBeenCalledTimes(1);
    const llmCall = vi.mocked(harness.generateStructuredReview).mock.calls[0]![0];
    expect(llmCall.provider).toBe("anthropic");
    expect(llmCall.model).toBe("claude-sonnet-4-6");
    expect(llmCall.apiKey).toBe("sk-ant-byok-test-key");
    expect(llmCall.prompt).toContain("src/api/login.ts");
    expect(llmCall.prompt).toContain("src/lib/session.ts");
    expect(llmCall.prompt).toContain("src/lib/crypto.ts");
    expect(llmCall.prompt).toContain("signCookie");
    expect(llmCall.prompt).not.toContain("sk-ant-byok-test-key");

    // Nitpick was filtered out; only the actionable security finding persisted.
    expect(result.filteredCount).toBe(1);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      reviewId: harness.getReview().id,
      filePath: "src/api/login.ts",
      startLine: 11,
      endLine: 15,
      severity: "high",
      category: "security",
      title: "Session created without validating email format",
    });

    // Review row records status, summary, totalTokens, estimatedCostUsd, and durationMs.
    expect(result.review.status).toBe("completed");
    expect(result.review.summary).toBe("Updates login and session creation.");
    expect(result.review.totalTokens).toBe(1800);
    // Claude Sonnet 4.6: (1500*3 + 300*15)/1_000_000 = 0.009000
    expect(result.review.estimatedCostUsd).toBe("0.009000");
    expect(result.review.durationMs).toBeGreaterThan(0);
  });

  it("fails with a clear MissingLlmKeyError and persists failed status when BYOK LLM key is missing", async () => {
    const harness = createAgentHarness({
      llmProvider: "openai",
      llmModel: "gpt-4.1",
      llmKey: null,
    });

    await expect(
      executeReviewAgent(
        {
          repoStore: harness.repoStore,
          reviewStore: harness.reviewStore,
          chunkStore: harness.chunkStore,
          credRepo: harness.credRepo,
          prefRepo: harness.prefRepo,
          embeddingsClient: harness.embeddingsClient,
          generateStructuredReview: harness.generateStructuredReview,
          now: harness.now,
        },
        {
          reviewId: harness.getReview().id,
          userId: harness.userId,
        },
      ),
    ).rejects.toBeInstanceOf(MissingLlmKeyError);

    expect(harness.generateStructuredReview).not.toHaveBeenCalled();
    expect(harness.getReview().status).toBe("failed");
    expect(harness.getReview().errorMessage).toContain("OpenAI");
    expect(harness.getReview().errorMessage).toContain("Settings");
  });

  it("degrades gracefully to FTS context when embeddings key is missing", async () => {
    const harness = createAgentHarness({
      llmProvider: "openai",
      llmModel: "gpt-4.1",
      llmKey: "sk-openai-valid",
      embeddingsKey: null,
    });

    const result = await executeReviewAgent(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        chunkStore: harness.chunkStore,
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        embeddingsClient: harness.embeddingsClient,
        generateStructuredReview: harness.generateStructuredReview,
        now: harness.now,
      },
      {
        reviewId: harness.getReview().id,
        userId: harness.userId,
      },
    );

    expect(result.status).toBe("completed");
    expect(harness.chunkStore.searchChunksByFts).toHaveBeenCalledTimes(2);
    expect(harness.generateStructuredReview).toHaveBeenCalledTimes(1);
  });

  it("redacts secrets from LLM prompts and persisted failure error messages", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const leakedDb =
      "postgresql://neondb_owner:npg_SecretReviewErr1@ep-test-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require";
    const byokKey = "sk-proj-byokReviewSecret999999";
    const harness = createAgentHarness({
      llmProvider: "openai",
      llmModel: "gpt-4.1",
      llmKey: byokKey,
      changedFiles: [
        {
          ...SAMPLE_CHANGED_FILES[0]!,
          hunks: [
            {
              ...SAMPLE_CHANGED_FILES[0]!.hunks[0]!,
              content: `+const db = "${leakedDb}";\n+const k = "${byokKey}";`,
            },
          ],
        },
      ],
      generateStructuredReview: vi.fn(async (input) => {
        expect(input.prompt).not.toContain("npg_SecretReviewErr1");
        expect(input.prompt).not.toContain(byokKey);
        throw new Error(`Provider failed with ${byokKey} and ${leakedDb}`);
      }),
    });

    await expect(
      executeReviewAgent(
        {
          repoStore: harness.repoStore,
          reviewStore: harness.reviewStore,
          chunkStore: harness.chunkStore,
          credRepo: harness.credRepo,
          prefRepo: harness.prefRepo,
          embeddingsClient: harness.embeddingsClient,
          generateStructuredReview: harness.generateStructuredReview,
          now: harness.now,
        },
        {
          reviewId: harness.getReview().id,
          userId: harness.userId,
        },
      ),
    ).rejects.toThrow();

    expect(harness.getReview().status).toBe("failed");
    expect(harness.getReview().errorMessage).not.toContain(byokKey);
    expect(harness.getReview().errorMessage).not.toContain(
      "npg_SecretReviewErr1",
    );
    expect(harness.getReview().errorMessage).toContain("[REDACTED]");
    warnSpy.mockRestore();
  });
});

describe("executeRunAiReview (Inngest wrapper)", () => {
  it("runs durable steps and wraps missing LLM key errors in NonRetriableError", async () => {
    const stepCalls: string[] = [];
    const step: StepRunnerLike = {
      run: vi.fn(async (id, fn) => {
        stepCalls.push(id);
        return fn();
      }) as StepRunnerLike["run"],
    };

    const okHarness = createAgentHarness();
    const okResult = await executeRunAiReview(
      {
        repoStore: okHarness.repoStore,
        reviewStore: okHarness.reviewStore,
        chunkStore: okHarness.chunkStore,
        credRepo: okHarness.credRepo,
        prefRepo: okHarness.prefRepo,
        embeddingsClient: okHarness.embeddingsClient,
        generateStructuredReview: okHarness.generateStructuredReview,
        now: okHarness.now,
      },
      {
        event: {
          name: "review/ai.requested",
          data: {
            reviewId: okHarness.getReview().id,
            repoId: okHarness.repo.id,
            userId: okHarness.userId,
          },
        },
        step,
      },
    );

    expect(okResult.status).toBe("completed");
    expect(stepCalls).toEqual([
      "load-review-and-start",
      "resolve-llm-config",
      "retrieve-rag-context",
      "run-llm-review",
      "persist-review-findings",
    ]);

    const missingKeyHarness = createAgentHarness({ llmKey: null });
    await expect(
      executeRunAiReview(
        {
          repoStore: missingKeyHarness.repoStore,
          reviewStore: missingKeyHarness.reviewStore,
          chunkStore: missingKeyHarness.chunkStore,
          credRepo: missingKeyHarness.credRepo,
          prefRepo: missingKeyHarness.prefRepo,
          embeddingsClient: missingKeyHarness.embeddingsClient,
          generateStructuredReview: missingKeyHarness.generateStructuredReview,
        },
        {
          event: {
            name: "review/ai.requested",
            data: {
              reviewId: missingKeyHarness.getReview().id,
              repoId: missingKeyHarness.repo.id,
              userId: missingKeyHarness.userId,
            },
          },
          step,
        },
      ),
    ).rejects.toBeInstanceOf(NonRetriableError);
  });
});
