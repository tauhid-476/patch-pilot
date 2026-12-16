import { describe, expect, it, vi } from "vitest";
import type {
  AiPreferencesRecord,
  AiPreferencesRepository,
} from "@/lib/credentials/preferences-repository";
import type {
  CredentialRecord,
  CredentialRepository,
} from "@/lib/credentials/repository";
import { chunkFile } from "@/lib/indexing/chunker";
import type {
  ChunkStore,
  CodeChunkInsert,
  StoredCodeChunk,
} from "@/lib/indexing/repository";
import { executePostReviewComment } from "@/lib/inngest/functions/post-review-comment";
import type { StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import { executeRunAiReview } from "@/lib/inngest/functions/run-ai-review";
import { executeVerifyReviewFindings } from "@/lib/inngest/functions/verify-review-findings";
import type {
  CreateRepositoryInput,
  RepoStore,
  RepositoryRecord,
} from "@/lib/repos/repository";
import { parseUnifiedDiff } from "@/lib/reviews/diff-parser";
import type {
  CompleteReviewInput,
  CreatePendingReviewInput,
  PrReviewRecord,
  ReviewDetailRecord,
  ReviewFindingRecord,
  ReviewStore,
  UpdateFindingVerificationInput,
} from "@/lib/reviews/repository";
import { getUserReviewDetail } from "@/lib/reviews/service";
import type { SandboxClient, SandboxInstance } from "@/lib/sandbox/client";
import {
  DEMO_GLOBAL_MAX_PER_HOUR,
  DEMO_USER_COOLDOWN_SECONDS,
  DEMO_USER_MAX_PER_HOUR,
  DemoRateLimitError,
  type DemoRunRecord,
  type DemoRunStore,
} from "./rate-limit";
import {
  DEMO_PR_DIFF,
  DEMO_SEED_FILES,
  getDemoRepoConfig,
} from "./seed-repo";
import { DemoConfigurationError, triggerDemoReview } from "./service";

const inlineStep: StepRunnerLike = {
  run: async (_id, fn) => fn(),
};

function createDemoPipelineHarness(options: {
  env?: Record<string, string | undefined>;
  nowMs?: number;
} = {}) {
  let currentNow = options.nowMs ?? Date.parse("2026-06-01T12:00:00.000Z");
  const now = () => currentNow;

  const repos: RepositoryRecord[] = [];
  const chunks: StoredCodeChunk[] = [];
  const reviews: PrReviewRecord[] = [];
  const findings: ReviewFindingRecord[] = [];
  const demoRunRows: Array<DemoRunRecord & { userId: string }> = [];
  const enqueuedAiEvents: Array<{
    reviewId: string;
    repoId: string;
    userId: string;
    allowPlatformFallback?: boolean;
  }> = [];

  const repoStore: Pick<
    RepoStore,
    "findDemoRepositoryByUser" | "createRepository" | "findRepositoryById"
  > = {
    async findDemoRepositoryByUser(userId) {
      const found = repos.find((r) => r.userId === userId && r.isDemo);
      return found
        ? { ...found, chunkCount: chunks.filter((c) => c.repoId === found.id).length }
        : null;
    },
    async createRepository(input: CreateRepositoryInput) {
      const created: RepositoryRecord = {
        id: `11111111-1111-4111-8111-${String(repos.length + 1).padStart(12, "0")}`,
        userId: input.userId,
        installationId: input.installationId,
        githubRepoId: input.githubRepoId,
        owner: input.owner,
        name: input.name,
        defaultBranch: input.defaultBranch,
        lastIndexedCommit: null,
        embeddingProvider: null,
        embeddingModel: null,
        isDemo: input.isDemo ?? false,
        status: input.status ?? "pending",
        chunkCount: 0,
        createdAt: new Date(currentNow),
      };
      repos.push(created);
      return { ...created };
    },
    async findRepositoryById(userId, repoId) {
      const found = repos.find((r) => r.id === repoId && r.userId === userId);
      return found
        ? { ...found, chunkCount: chunks.filter((c) => c.repoId === found.id).length }
        : null;
    },
  };

  const chunkStore: ChunkStore = {
    async setRepositoryIndexingStatus(repoId, status, lastIndexedCommit, embeddingMeta) {
      const repo = repos.find((r) => r.id === repoId);
      if (!repo) return;
      repo.status = status;
      if (lastIndexedCommit !== undefined) {
        repo.lastIndexedCommit = lastIndexedCommit;
      }
      if (embeddingMeta !== undefined) {
        repo.embeddingProvider = embeddingMeta.embeddingProvider;
        repo.embeddingModel = embeddingMeta.embeddingModel;
      }
    },
    async listFileHashesByRepo(repoId) {
      const map = new Map<string, string>();
      for (const c of chunks.filter((item) => item.repoId === repoId)) {
        map.set(c.filePath, c.fileHash);
      }
      return map;
    },
    async deleteChunksForFiles(repoId, filePaths) {
      const toDelete = new Set(filePaths);
      for (let i = chunks.length - 1; i >= 0; i -= 1) {
        if (chunks[i]!.repoId === repoId && toDelete.has(chunks[i]!.filePath)) {
          chunks.splice(i, 1);
        }
      }
    },
    async deleteAllChunksForRepo(repoId) {
      for (let i = chunks.length - 1; i >= 0; i -= 1) {
        if (chunks[i]!.repoId === repoId) {
          chunks.splice(i, 1);
        }
      }
    },
    async insertChunks(repoId, items: CodeChunkInsert[]) {
      for (const item of items) {
        chunks.push({
          id: `chunk-${chunks.length + 1}`,
          repoId,
          filePath: item.filePath,
          fileHash: item.fileHash,
          symbolName: item.symbolName,
          startLine: item.startLine,
          endLine: item.endLine,
          language: item.language,
          content: item.content,
        });
      }
    },
    async countChunksByRepo(repoId) {
      return chunks.filter((c) => c.repoId === repoId).length;
    },
    async countEmbeddedChunksByRepo() {
      return 0;
    },
    async listRepoChunkFiles() {
      return [];
    },
    async queryRepoChunks(repoId) {
      const matching = chunks.filter((c) => c.repoId === repoId);
      return { chunks: matching, total: matching.length };
    },
    async searchChunksByFts(repoId, query, opts) {
      const terms = query
        .toLowerCase()
        .split(/\W+/)
        .filter((t) => t.length > 2);
      return chunks
        .filter((c) => c.repoId === repoId)
        .map((chunk) => {
          const hay = `${chunk.filePath} ${chunk.symbolName ?? ""} ${chunk.content}`.toLowerCase();
          const score = terms.reduce(
            (sum, term) => sum + (hay.includes(term) ? 1 : 0),
            0,
          );
          return { chunk, ftsScore: score };
        })
        .filter((hit) => hit.ftsScore > 0)
        .sort((a, b) => b.ftsScore - a.ftsScore)
        .slice(0, opts?.limit ?? 5);
    },
  };

  const reviewStore: ReviewStore = {
    async findById(reviewId) {
      return reviews.find((r) => r.id === reviewId) ?? null;
    },
    async findUserReviewById(userId, reviewId): Promise<ReviewDetailRecord | null> {
      const review = reviews.find((r) => r.id === reviewId);
      if (!review) return null;
      const repo = repos.find((r) => r.id === review.repoId && r.userId === userId);
      if (!repo) return null;
      return {
        ...review,
        repoOwner: repo.owner,
        repoName: repo.name,
        repoStatus: repo.status,
        repoLastIndexedCommit: repo.lastIndexedCommit,
        findings: findings
          .filter((f) => f.reviewId === review.id)
          .map((f) => ({ ...f })),
      };
    },
    async findByRepoPrCommit(repoId, prNumber, commitSha) {
      return (
        reviews.find(
          (r) =>
            r.repoId === repoId &&
            r.prNumber === prNumber &&
            r.commitSha === commitSha,
        ) ?? null
      );
    },
    async createPendingReview(input: CreatePendingReviewInput) {
      const existing = await this.findByRepoPrCommit(
        input.repoId,
        input.prNumber,
        input.commitSha,
      );
      if (existing) {
        return { review: existing, created: false };
      }
      const created: PrReviewRecord = {
        id: `33333333-3333-4333-8333-${String(reviews.length + 1).padStart(12, "0")}`,
        repoId: input.repoId,
        prNumber: input.prNumber,
        prTitle: input.prTitle,
        commitSha: input.commitSha,
        deliveryId: input.deliveryId ?? null,
        baseBranch: input.baseBranch ?? null,
        headBranch: input.headBranch ?? null,
        prUrl: input.prUrl ?? null,
        changedFiles: input.changedFiles,
        status: "pending",
        summary: null,
        errorMessage: null,
        totalTokens: null,
        estimatedCostUsd: null,
        durationMs: null,
        createdAt: new Date(currentNow),
      };
      reviews.push(created);
      return { review: created, created: true };
    },
    async markReviewRunning(reviewId) {
      const r = reviews.find((item) => item.id === reviewId);
      if (!r) return null;
      r.status = "running";
      return r;
    },
    async completeReviewWithFindings(input: CompleteReviewInput) {
      const r = reviews.find((item) => item.id === input.reviewId);
      if (!r) throw new Error("Review not found");
      r.status = "completed";
      r.summary = input.summary;
      r.totalTokens = input.totalTokens;
      r.estimatedCostUsd = input.estimatedCostUsd;
      r.durationMs = input.durationMs;

      const inserted: ReviewFindingRecord[] = input.findings.map((f, idx) => ({
        id: `44444444-4444-4444-8444-${String(findings.length + idx + 1).padStart(12, "0")}`,
        reviewId: r.id,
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
      }));
      findings.push(...inserted);
      return { review: r, findings: inserted };
    },
    async failReview(input) {
      const r = reviews.find((item) => item.id === input.reviewId);
      if (!r) return null;
      r.status = "failed";
      r.errorMessage = input.errorMessage;
      return r;
    },
    async updateFindingVerification(input: UpdateFindingVerificationInput) {
      const f = findings.find((item) => item.id === input.findingId);
      if (!f) return null;
      f.verificationStatus = input.verificationStatus;
      if (input.proposedDiff !== undefined) f.proposedDiff = input.proposedDiff;
      if (input.sandboxLogs !== undefined) f.sandboxLogs = input.sandboxLogs;
      f.attempts = input.attempts;
      return f;
    },
    async listFindingsByReview(reviewId) {
      return findings.filter((f) => f.reviewId === reviewId);
    },
    async listReviewsByUser() {
      return [];
    },
    async countReviewsByUser() {
      return reviews.length;
    },
    async findActiveDemoReviewByUser(userId, since) {
      const userRepoIds = new Set(
        repos.filter((r) => r.userId === userId && r.isDemo).map((r) => r.id),
      );
      return (
        reviews.find((r) => {
          if (!userRepoIds.has(r.repoId)) return false;
          if (r.createdAt < since) return false;
          if (r.status === "pending" || r.status === "running") return true;
          if (r.status === "completed") {
            return findings.some(
              (f) => f.reviewId === r.id && f.verificationStatus === "pending",
            );
          }
          return false;
        }) ?? null
      );
    },
  };

  const demoStore: DemoRunStore = {
    async countRecentRunsByUser(userId, since) {
      return demoRunRows.filter(
        (row) => row.userId === userId && row.createdAt >= since,
      ).length;
    },
    async countRecentRunsGlobal(since) {
      return demoRunRows.filter((row) => row.createdAt >= since).length;
    },
    async findLatestRunByUser(userId) {
      const matching = demoRunRows
        .filter((row) => row.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return matching[0] ?? null;
    },
    async recordRun(input) {
      demoRunRows.push({
        id: `demo-run-${demoRunRows.length + 1}`,
        userId: input.userId,
        reviewId: input.reviewId,
        createdAt: input.createdAt ?? new Date(currentNow),
      });
    },
  };

  // User has ZERO BYOK keys configured!
  const credRepo = {
    async list() {
      return [] as CredentialRecord[];
    },
    async find() {
      return null;
    },
  } as unknown as CredentialRepository;

  const prefRepo = {
    async find(): Promise<AiPreferencesRecord | null> {
      return null;
    },
  } as unknown as AiPreferencesRepository;

  return {
    now,
    advanceTime(ms: number) {
      currentNow += ms;
    },
    repos,
    chunks,
    reviews,
    findings,
    demoRunRows,
    enqueuedAiEvents,
    repoStore,
    chunkStore,
    reviewStore,
    demoStore,
    credRepo,
    prefRepo,
    deps: {
      repoStore,
      chunkStore,
      reviewStore,
      demoStore,
      credRepo,
      prefRepo,
      enqueueAiReview: async (data: {
        reviewId: string;
        repoId: string;
        userId: string;
        allowPlatformFallback?: boolean;
      }) => {
        enqueuedAiEvents.push(data);
      },
      env: options.env ?? {
        PLATFORM_OPENAI_API_KEY: "sk-platform-demo-openai",
        PLATFORM_E2B_API_KEY: "e2b_platform_demo_key",
      },
      now,
    },
  };
}

describe("1-Click Demo Mode", () => {
  it("provides a seeded repository with an intentional bug, a Vitest suite (1 pass, 1 fail), and parseable PR diff", async () => {
    const config = getDemoRepoConfig({});
    expect(config.owner).toBe("patchpilot-demo");
    expect(config.name).toBe("checkout-guard");

    const filePaths = DEMO_SEED_FILES.map((f) => f.path);
    expect(filePaths).toEqual(
      expect.arrayContaining([
        "package.json",
        "src/pricing.ts",
        "src/checkout.ts",
        "src/pricing.test.ts",
      ]),
    );

    const parsedDiff = parseUnifiedDiff(DEMO_PR_DIFF);
    expect(parsedDiff.map((f) => f.path)).toEqual([
      "src/pricing.ts",
      "src/checkout.ts",
      "src/pricing.test.ts",
    ]);

    const pricingFile = DEMO_SEED_FILES.find((f) => f.path === "src/pricing.ts")!;
    const pricingChunks = await chunkFile({
      filePath: pricingFile.path,
      content: pricingFile.content,
      fileHash: pricingFile.sha256,
    });
    expect(pricingChunks.map((c) => c.symbolName)).toEqual(
      expect.arrayContaining(["calculateSubtotal", "applyDiscount"]),
    );

    // Evaluate the seeded pricing module: calculateSubtotal passes, applyDiscount fails until / 100 is fixed.
    const testFile = DEMO_SEED_FILES.find((f) => f.path === "src/pricing.test.ts")!;
    expect(testFile.content).toContain("calculates subtotal in integer cents");
    expect(testFile.content).toContain("applies a percentage discount");
    expect(pricingFile.content).toContain("subtotalCents * discountPercent");
  });

  it("triggers and runs the full demo pipeline (AI review + E2B sandbox verification) without user BYOK keys or GitHub App", async () => {
    const origOpenAi = process.env.PLATFORM_OPENAI_API_KEY;
    const origE2b = process.env.PLATFORM_E2B_API_KEY;
    process.env.PLATFORM_OPENAI_API_KEY = "sk-platform-demo-openai";
    process.env.PLATFORM_E2B_API_KEY = "e2b_platform_demo_key";

    try {
      const h = createDemoPipelineHarness();
      const triggerResult = await triggerDemoReview(h.deps, {
        userId: "user_no_byok",
      });

      expect(triggerResult).toMatchObject({
        repoFullName: "patchpilot-demo/checkout-guard",
        prNumber: 1,
        status: "pending",
        llmSource: "platform",
        e2bSource: "platform",
      });

      expect(h.repos[0]?.installationId).toBeNull();
      expect(h.repos[0]?.isDemo).toBe(true);
      expect(h.repos[0]?.status).toBe("indexed");
      expect(h.chunks.length).toBeGreaterThan(0);
      expect(h.enqueuedAiEvents).toEqual([
        {
          reviewId: triggerResult.reviewId,
          repoId: triggerResult.repoId,
          userId: "user_no_byok",
          allowPlatformFallback: true,
        },
      ]);

      // Step 1: Run AI Review Agent with platform fallback key & FTS RAG context
      const aiEvent = h.enqueuedAiEvents[0]!;
      const generateStructuredReview = vi.fn(async (input) => {
        expect(input.apiKey).toBe("sk-platform-demo-openai");
        expect(input.prompt).toContain("src/pricing.ts");
        return {
          output: {
            summary:
              "Found a critical percentage scaling bug in applyDiscount that wipes out discounted totals.",
            findings: [
              {
                filePath: "src/pricing.ts",
                startLine: 41,
                endLine: 42,
                severity: "critical" as const,
                category: "bug" as const,
                title: "applyDiscount multiplies by raw discountPercent instead of dividing by 100",
                explanation:
                  "discountPercent is validated in 0-100, so multiplying subtotalCents * discountPercent subtracts 20x the subtotal for a 20% discount.",
                suggestedPatch:
                  "-  const discountCents = Math.round(subtotalCents * discountPercent);\n+  const discountCents = Math.round(subtotalCents * (discountPercent / 100));",
                confidence: 0.99,
                isNitpick: false,
              },
            ],
          },
          usage: { inputTokens: 600, outputTokens: 200, totalTokens: 800 },
        };
      });

      const aiOutcome = await executeRunAiReview(
        {
          repoStore: h.repoStore,
          reviewStore: h.reviewStore,
          chunkStore: h.chunkStore,
          credRepo: h.credRepo,
          prefRepo: h.prefRepo,
          embeddingsClient: {
            embedTexts: vi.fn(),
            embedQuery: vi.fn(),
          },
          generateStructuredReview,
          now: h.now,
        },
        {
          event: { name: "review/ai.requested", data: aiEvent },
          step: inlineStep,
        },
      );

      expect(aiOutcome.findings).toHaveLength(1);
      expect(aiOutcome.findings[0]?.verificationStatus).toBe("pending");

      // Step 2: Run E2B Sandbox Verification Loop using materialized demo seed files (no git clone, no GitHub App)
      const sandboxFiles = new Map<string, string>();
      const commandsRun: string[] = [];
      const killMock = vi.fn(async () => true);

      const sandboxInstance: SandboxInstance = {
        sandboxId: "sbx_demo_001",
        commands: {
          run: vi.fn(async (cmd) => {
            commandsRun.push(cmd);
            if (cmd.includes("TEST_SCRIPT:")) {
              return {
                exitCode: 0,
                stdout: "FILE:package.json\nTEST_SCRIPT:vitest run\nBIN:npm",
                stderr: "",
              };
            }
            if (cmd === "npm test") {
              const pricing = sandboxFiles.get("/home/user/repo/src/pricing.ts") ?? "";
              const fixed = pricing.includes("discountPercent / 100");
              return fixed
                ? {
                    exitCode: 0,
                    stdout: "Test Files  1 passed (1)\n     Tests  2 passed (2)",
                    stderr: "",
                  }
                : {
                    exitCode: 1,
                    stdout: "Test Files  1 failed (1)\n     Tests  1 failed | 1 passed (2)",
                    stderr: "AssertionError: expected 0 to be 8000",
                  };
            }
            if (cmd.includes("git diff")) {
              return { exitCode: 0, stdout: "", stderr: "" };
            }
            return { exitCode: 0, stdout: "", stderr: "" };
          }),
        },
        files: {
          read: vi.fn(async (filePath) => {
            const val = sandboxFiles.get(filePath);
            if (val === undefined) throw new Error(`ENOENT: ${filePath}`);
            return val;
          }),
          write: vi.fn(async (filePath, content) => {
            sandboxFiles.set(filePath, content);
          }),
        },
        kill: killMock,
      };

      const sandboxClient: SandboxClient = {
        create: vi.fn(async (opts) => {
          expect(opts.apiKey).toBe("e2b_platform_demo_key");
          return sandboxInstance;
        }),
      };

      const verifyOutcome = await executeVerifyReviewFindings(
        {
          repoStore: h.repoStore,
          reviewStore: h.reviewStore,
          credRepo: h.credRepo,
          prefRepo: h.prefRepo,
          sandboxClient,
          runVerificationAgent: async ({ tools }) => {
            const execOpts = (id: string) =>
              ({ toolCallId: id, messages: [], context: {} }) as Parameters<
                NonNullable<typeof tools.readFile.execute>
              >[1];
            await tools.readFile.execute!(
              { filePath: "src/pricing.ts" },
              execOpts("tc1"),
            );
            await tools.applyPatch.execute!(
              {
                filePath: "src/pricing.ts",
                search: "const discountCents = Math.round(subtotalCents * discountPercent);",
                replace:
                  "const discountCents = Math.round(subtotalCents * (discountPercent / 100));",
              },
              execOpts("tc2"),
            );
            await tools.runTests.execute!(
              { reason: "Verify percentage discount fix" },
              execOpts("tc3"),
            );
            return { totalTokens: 450 };
          },
          now: h.now,
        },
        {
          event: {
            name: "review/verification.requested",
            data: {
              reviewId: triggerResult.reviewId,
              repoId: triggerResult.repoId,
              userId: "user_no_byok",
              allowPlatformFallback: true,
            },
          },
          step: inlineStep,
        },
      );

      expect(verifyOutcome.verifiedPassCount).toBe(1);
      expect(killMock).toHaveBeenCalledTimes(1);
      expect(commandsRun.some((c) => c.includes("git clone"))).toBe(false);
      expect(commandsRun.some((c) => c.includes("git init"))).toBe(true);

      // Step 3: Post-comment step cleanly skips when no GitHub App installation exists
      const commentOutcome = await executePostReviewComment(
        {
          repoStore: h.repoStore,
          reviewStore: h.reviewStore,
          githubClient: null,
        },
        {
          event: {
            name: "review/comment.requested",
            data: {
              reviewId: triggerResult.reviewId,
              repoId: triggerResult.repoId,
              userId: "user_no_byok",
            },
          },
          step: inlineStep,
        },
      );
      expect(commentOutcome).toEqual({
        status: "skipped",
        reviewId: triggerResult.reviewId,
        reason: "missing_installation",
      });

      // Step 4: Verify review detail payload renders verified finding & logs
      const detail = await getUserReviewDetail(
        h.reviewStore,
        "user_no_byok",
        triggerResult.reviewId,
      );
      expect(detail).not.toBeNull();
      expect(detail?.status).toBe("completed");
      expect(detail?.findings).toHaveLength(1);
      expect(detail?.findings[0]?.verificationStatus).toBe("verified_pass");
      expect(detail?.findings[0]?.proposedDiff).toContain("discountPercent / 100");
      expect(detail?.findings[0]?.sandboxLogs).toContain("Tests  2 passed (2)");
    } finally {
      if (origOpenAi === undefined) delete process.env.PLATFORM_OPENAI_API_KEY;
      else process.env.PLATFORM_OPENAI_API_KEY = origOpenAi;
      if (origE2b === undefined) delete process.env.PLATFORM_E2B_API_KEY;
      else process.env.PLATFORM_E2B_API_KEY = origE2b;
    }
  });

  it("enforces in-flight deduplication, per-user cooldown, per-user hourly cap, and global hourly cap", async () => {
    const h = createDemoPipelineHarness();

    // 1. First run succeeds and leaves review pending -> blocks concurrent run
    const first = await triggerDemoReview(h.deps, { userId: "user_1" });
    await expect(
      triggerDemoReview(h.deps, { userId: "user_1" }),
    ).rejects.toMatchObject({
      name: "DemoRateLimitError",
      activeReviewId: first.reviewId,
    });

    // Complete the first review so in-flight check clears, then test cooldown (< 60s)
    await h.reviewStore.completeReviewWithFindings({
      reviewId: first.reviewId,
      summary: "Done",
      totalTokens: 100,
      estimatedCostUsd: "0.001000",
      durationMs: 500,
      findings: [],
    });

    h.advanceTime(10_000);
    await expect(
      triggerDemoReview(h.deps, { userId: "user_1" }),
    ).rejects.toBeInstanceOf(DemoRateLimitError);

    // Advance past cooldown for runs 2 and 3, then 4th run hits per-user hourly cap
    for (let i = 1; i < DEMO_USER_MAX_PER_HOUR; i += 1) {
      h.advanceTime((DEMO_USER_COOLDOWN_SECONDS + 5) * 1000);
      const next = await triggerDemoReview(h.deps, { userId: "user_1" });
      await h.reviewStore.completeReviewWithFindings({
        reviewId: next.reviewId,
        summary: "Done",
        totalTokens: 100,
        estimatedCostUsd: "0.001000",
        durationMs: 500,
        findings: [],
      });
    }

    h.advanceTime((DEMO_USER_COOLDOWN_SECONDS + 5) * 1000);
    await expect(
      triggerDemoReview(h.deps, { userId: "user_1" }),
    ).rejects.toThrow(/Demo limit reached/);

    // Global cap blocks even a brand-new user when global runs reach DEMO_GLOBAL_MAX_PER_HOUR
    for (let i = h.demoRunRows.length; i < DEMO_GLOBAL_MAX_PER_HOUR; i += 1) {
      await h.demoStore.recordRun({
        userId: `other_user_${i}`,
        reviewId: null,
        createdAt: new Date(h.now()),
      });
    }

    await expect(
      triggerDemoReview(h.deps, { userId: "fresh_user" }),
    ).rejects.toThrow(/capacity/i);
  });

  it("fails fast without consuming rate-limit quota when neither BYOK nor platform keys exist", async () => {
    const h = createDemoPipelineHarness({ env: {} });

    await expect(
      triggerDemoReview(h.deps, { userId: "user_no_keys" }),
    ).rejects.toBeInstanceOf(DemoConfigurationError);
    expect(h.demoRunRows).toHaveLength(0);
    expect(h.reviews).toHaveLength(0);
  });
});
