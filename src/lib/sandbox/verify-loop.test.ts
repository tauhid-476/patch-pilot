import { MockLanguageModelV4 } from "ai/test";
import { NonRetriableError } from "inngest";
import { describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/lib/credentials/crypto";
import type {
  AiPreferencesRecord,
  AiPreferencesRepository,
} from "@/lib/credentials/preferences-repository";
import type {
  CredentialRecord,
  CredentialRepository,
} from "@/lib/credentials/repository";
import type { StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import { executeVerifyReviewFindings } from "@/lib/inngest/functions/verify-review-findings";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import type {
  PrReviewRecord,
  ReviewFindingRecord,
  ReviewStore,
  UpdateFindingVerificationInput,
} from "@/lib/reviews/repository";
import type { SandboxClient, SandboxInstance } from "./client";
import {
  createFixVerificationAgent,
  createSandboxVerificationTools,
  executeFixVerificationLoop,
  isVerificationEligibleFinding,
  VERIFICATION_MAX_STEPS,
  VERIFICATION_TOOL_CONCURRENCY,
  type VerificationLoopState,
} from "./verify-loop";

const TEST_MASTER_KEY = Buffer.alloc(32, 9).toString("base64");

function makeFinding(
  overrides: Partial<ReviewFindingRecord> = {},
): ReviewFindingRecord {
  return {
    id: "44444444-4444-4444-8444-000000000001",
    reviewId: "33333333-3333-4333-8333-000000000001",
    filePath: "src/math.ts",
    startLine: 1,
    endLine: 3,
    severity: "critical",
    category: "bug",
    title: "add subtracts instead of adding",
    explanation: "add(a, b) returns a - b instead of a + b.",
    proposedDiff: "-  return a - b;\n+  return a + b;",
    verificationStatus: "pending",
    sandboxLogs: null,
    attempts: 0,
    ...overrides,
  };
}

function createVerificationHarness(options: {
  findings?: ReviewFindingRecord[];
  e2bKey?: string | null;
  llmKey?: string | null;
  initialFiles?: Record<string, string>;
  testHandler?: (files: Map<string, string>, runIndex: number) => {
    exitCode: number;
    stdout: string;
    stderr: string;
  };
  throwOnTestRun?: Error;
  modelOverride?: MockLanguageModelV4;
  detectedTestCommand?: string | null;
} = {}) {
  process.env.CREDENTIALS_ENCRYPTION_KEY = TEST_MASTER_KEY;
  const userId = "user_verify_1";
  const repoId = "22222222-2222-4222-8222-000000000001";
  const reviewId = "33333333-3333-4333-8333-000000000001";

  const repo: RepositoryRecord = {
    id: repoId,
    userId,
    installationId: 5001,
    githubRepoId: 4201,
    owner: "octocat",
    name: "patch-pilot-demo",
    defaultBranch: "main",
    lastIndexedCommit: "commit-main",
    embeddingProvider: "openai",
    embeddingModel: "text-embedding-3-small",
    status: "indexed",
    chunkCount: 2,
    createdAt: new Date("2026-04-01T12:00:00.000Z"),
  };

  const review: PrReviewRecord = {
    id: reviewId,
    repoId,
    prNumber: 17,
    prTitle: "Fix arithmetic helper",
    commitSha: "sha-pr-17",
    deliveryId: "del-17",
    baseBranch: "main",
    headBranch: "fix/math",
    prUrl: "https://github.com/octocat/patch-pilot-demo/pull/17",
    changedFiles: [],
    status: "completed",
    summary: "Found arithmetic bug.",
    errorMessage: null,
    totalTokens: 1200,
    estimatedCostUsd: "0.004000",
    durationMs: 1200,
    createdAt: new Date("2026-04-03T10:00:00.000Z"),
  };

  const findings: ReviewFindingRecord[] = (
    options.findings ?? [makeFinding()]
  ).map((f) => ({ ...f }));

  const repoStore: Pick<RepoStore, "findRepositoryById"> = {
    findRepositoryById: vi.fn(async (uid, rid) =>
      uid === userId && rid === repoId ? repo : null,
    ),
  };

  const reviewStore: Pick<
    ReviewStore,
    "findById" | "listFindingsByReview" | "updateFindingVerification"
  > = {
    findById: vi.fn(async (id) => (id === reviewId ? review : null)),
    listFindingsByReview: vi.fn(async (id) =>
      id === reviewId ? findings.map((f) => ({ ...f })) : [],
    ),
    updateFindingVerification: vi.fn(
      async (input: UpdateFindingVerificationInput) => {
        const target = findings.find((f) => f.id === input.findingId);
        if (!target) return null;
        target.verificationStatus = input.verificationStatus;
        if (input.proposedDiff !== undefined) {
          target.proposedDiff = input.proposedDiff;
        }
        if (input.sandboxLogs !== undefined) {
          target.sandboxLogs = input.sandboxLogs;
        }
        target.attempts = input.attempts;
        return { ...target };
      },
    ),
  };

  const credMap = new Map<string, CredentialRecord>();
  const e2bSecret =
    options.e2bKey === undefined ? "e2b_user_secret_key_9999" : options.e2bKey;
  if (e2bSecret) {
    credMap.set(`${userId}:e2b`, {
      provider: "e2b",
      encryptedValue: encryptSecret(
        e2bSecret,
        TEST_MASTER_KEY,
        `${userId}:e2b`,
      ),
      fingerprint: "fp-e2b",
      hint: "9999",
      status: "valid",
      lastValidatedAt: new Date(),
      updatedAt: new Date(),
    });
  }

  const llmSecret =
    options.llmKey === undefined ? "sk-openai-user-secret-key-1234" : options.llmKey;
  if (llmSecret) {
    credMap.set(`${userId}:openai`, {
      provider: "openai",
      encryptedValue: encryptSecret(
        llmSecret,
        TEST_MASTER_KEY,
        `${userId}:openai`,
      ),
      fingerprint: "fp-llm",
      hint: "1234",
      status: "valid",
      lastValidatedAt: new Date(),
      updatedAt: new Date(),
    });
  }

  const credRepo = {
    find: vi.fn(async (uid: string, provider: string) => {
      return credMap.get(`${uid}:${provider}`) ?? null;
    }),
  } as unknown as CredentialRepository;

  const prefRecord: AiPreferencesRecord = {
    llmProvider: "openai",
    llmModel: "gpt-4.1",
    embeddingProvider: "openai",
    embeddingModel: "text-embedding-3-small",
    updatedAt: new Date(),
  };

  const prefRepo = {
    find: vi.fn(async (uid: string) => (uid === userId ? prefRecord : null)),
  } as unknown as AiPreferencesRepository;

  const files = new Map<string, string>(
    Object.entries(
      options.initialFiles ?? {
        "/home/user/repo/src/math.ts": [
          "export function add(a: number, b: number) {",
          "  return a - b;",
          "}",
          "",
        ].join("\n"),
      },
    ),
  );
  const originalFiles = new Map(files);

  const killMock = vi.fn(async () => true);
  let testRunCount = 0;

  const sandboxInstance: SandboxInstance = {
    sandboxId: "sbx_verify_001",
    commands: {
      run: vi.fn(async (cmd) => {
        if (cmd.includes("clone --depth 1")) {
          return { exitCode: 0, stdout: "", stderr: "Cloning into '/home/user/repo'..." };
        }
        if (cmd.includes("TEST_SCRIPT:")) {
          if (options.detectedTestCommand === null) {
            return { exitCode: 0, stdout: "FILE:package.json\nBIN:npm", stderr: "" };
          }
          return {
            exitCode: 0,
            stdout: "FILE:package.json\nFILE:pnpm-lock.yaml\nTEST_SCRIPT:vitest run\nBIN:pnpm",
            stderr: "",
          };
        }
        if (cmd === "pnpm install --frozen-lockfile") {
          return { exitCode: 0, stdout: "Installed dependencies", stderr: "" };
        }
        if (cmd.startsWith("git reset --hard")) {
          for (const [k, v] of originalFiles.entries()) {
            files.set(k, v);
          }
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (cmd.includes("git diff")) {
          // Force snapshot unified diff fallback unless test provides git diff
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (cmd === "pnpm test" || cmd === "npm test") {
          if (options.throwOnTestRun) {
            throw options.throwOnTestRun;
          }
          testRunCount += 1;
          if (options.testHandler) {
            return options.testHandler(files, testRunCount);
          }
          const content = files.get("/home/user/repo/src/math.ts") ?? "";
          if (content.includes("return a + b;")) {
            return {
              exitCode: 0,
              stdout: "PASS src/math.test.ts (2 tests)",
              stderr: "",
            };
          }
          return {
            exitCode: 1,
            stdout: "FAIL src/math.test.ts",
            stderr: "AssertionError: expected -1 to equal 5",
          };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      }),
    },
    files: {
      read: vi.fn(async (filePath: string) => {
        const val = files.get(filePath);
        if (val === undefined) {
          throw new Error(`ENOENT: no such file ${filePath}`);
        }
        return val;
      }),
      write: vi.fn(async (filePath: string, content: string) => {
        files.set(filePath, content);
      }),
    },
    kill: killMock,
  };

  const createSandboxMock = vi.fn(async () => sandboxInstance);
  const sandboxClient: SandboxClient = { create: createSandboxMock };

  return {
    userId,
    repo,
    review,
    findings,
    repoStore,
    reviewStore,
    credRepo,
    prefRepo,
    sandboxClient,
    createSandboxMock,
    killMock,
    files,
    githubClient: {
      createInstallationToken: vi.fn(async () => "ghs_verify_install_secret_abc"),
    },
  };
}

function makeToolCallStep(
  toolCalls: Array<{ id: string; name: string; input: Record<string, unknown> }>,
) {
  return {
    content: toolCalls.map((call) => ({
      type: "tool-call" as const,
      toolCallId: call.id,
      toolName: call.name,
      input: JSON.stringify(call.input),
    })),
    finishReason: { unified: "tool-calls" as const, raw: undefined },
    usage: {
      inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 25, text: 0, reasoning: 0 },
    },
    warnings: [],
  };
}

function makeStopStep(text: string) {
  return {
    content: [{ type: "text" as const, text }],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage: {
      inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 10, text: 10, reasoning: 0 },
    },
    warnings: [],
  };
}

describe("Verified fix loop", () => {
  it("only allows critical/high fixable findings to enter the loop and skips others without creating a sandbox", async () => {
    const mediumBug = makeFinding({
      id: "44444444-4444-4444-8444-000000000001",
      severity: "medium",
      category: "bug",
    });
    const lowSecurity = makeFinding({
      id: "44444444-4444-4444-8444-000000000002",
      severity: "low",
      category: "security",
    });
    const highArch = makeFinding({
      id: "44444444-4444-4444-8444-000000000003",
      severity: "high",
      category: "architecture",
    });
    const criticalNoPatch = makeFinding({
      id: "44444444-4444-4444-8444-000000000004",
      severity: "critical",
      category: "bug",
      proposedDiff: null,
    });

    expect(isVerificationEligibleFinding(mediumBug)).toBe(false);
    expect(isVerificationEligibleFinding(lowSecurity)).toBe(false);
    expect(isVerificationEligibleFinding(highArch)).toBe(false);
    expect(isVerificationEligibleFinding(criticalNoPatch)).toBe(false);
    expect(isVerificationEligibleFinding(makeFinding({ severity: "high", category: "security" }))).toBe(true);

    const harness = createVerificationHarness({
      findings: [mediumBug, lowSecurity, highArch, criticalNoPatch],
    });

    const result = await executeFixVerificationLoop(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        sandboxClient: harness.sandboxClient,
      },
      { reviewId: harness.review.id, userId: harness.userId },
    );

    expect(harness.createSandboxMock).not.toHaveBeenCalled();
    expect(result.sandboxId).toBeNull();
    expect(result.skippedCount).toBe(4);
    expect(result.verifiedPassCount).toBe(0);
    expect(result.verificationFailedCount).toBe(0);
    expect(harness.findings.every((f) => f.verificationStatus === "skipped")).toBe(true);
  });

  it("runs ToolLoopAgent with readFile/applyPatch/runTests, passes on first attempt, records exact unified diff + redacted logs, and kills sandbox", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        makeToolCallStep([
          { id: "tc-1", name: "readFile", input: { filePath: "src/math.ts" } },
        ]),
        makeToolCallStep([
          {
            id: "tc-2",
            name: "applyPatch",
            input: {
              filePath: "src/math.ts",
              search: "return a - b;",
              replace: "return a + b;",
            },
          },
        ]),
        makeToolCallStep([
          { id: "tc-3", name: "runTests", input: { reason: "Verify add fix" } },
        ]),
        makeStopStep("Verified fix passes all tests."),
      ],
    });

    const harness = createVerificationHarness({
      findings: [
        makeFinding({ severity: "critical", category: "bug" }),
        makeFinding({
          id: "44444444-4444-4444-8444-000000000009",
          severity: "medium",
          category: "performance",
        }),
      ],
      testHandler: (files) => {
        const content = files.get("/home/user/repo/src/math.ts") ?? "";
        return {
          exitCode: content.includes("return a + b;") ? 0 : 1,
          stdout:
            "PASS src/math.test.ts\nleaky=e2b_user_secret_key_9999 sk-openai-user-secret-key-1234",
          stderr: "token=ghs_verify_install_secret_abc",
        };
      },
    });

    const result = await executeFixVerificationLoop(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        githubClient: harness.githubClient,
        sandboxClient: harness.sandboxClient,
        modelOverride: model,
      },
      { reviewId: harness.review.id, userId: harness.userId },
    );

    expect(model.doGenerateCalls).toHaveLength(4);
    expect(result.sandboxId).toBe("sbx_verify_001");
    expect(result.verifiedPassCount).toBe(1);
    expect(result.skippedCount).toBe(1);
    expect(result.teardown).toMatchObject({ attempted: true, killed: true });
    expect(harness.killMock).toHaveBeenCalledTimes(1);

    const verifiedFinding = harness.findings[0]!;
    expect(verifiedFinding.verificationStatus).toBe("verified_pass");
    expect(verifiedFinding.attempts).toBe(1);
    expect(verifiedFinding.proposedDiff).toContain("--- a/src/math.ts");
    expect(verifiedFinding.proposedDiff).toContain("+++ b/src/math.ts");
    expect(verifiedFinding.proposedDiff).toContain("-  return a - b;");
    expect(verifiedFinding.proposedDiff).toContain("+  return a + b;");

    expect(verifiedFinding.sandboxLogs).toContain("PASS src/math.test.ts");
    expect(verifiedFinding.sandboxLogs).not.toContain("e2b_user_secret_key_9999");
    expect(verifiedFinding.sandboxLogs).not.toContain("sk-openai-user-secret-key-1234");
    expect(verifiedFinding.sandboxLogs).not.toContain("ghs_verify_install_secret_abc");
    expect(verifiedFinding.sandboxLogs).toContain("[REDACTED]");

    expect(harness.findings[1]!.verificationStatus).toBe("skipped");
  });

  it("reads stderr/stdout on failing tests and self-corrects on retry to VERIFIED_PASS", async () => {
    const promptsSeen: string[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        promptsSeen.push(JSON.stringify(options.prompt));
        const callIndex = model.doGenerateCalls.length;
        if (callIndex === 0) {
          return makeToolCallStep([
            { id: "tc-1", name: "readFile", input: { filePath: "src/math.ts" } },
          ]);
        }
        if (callIndex === 1) {
          return makeToolCallStep([
            {
              id: "tc-2",
              name: "applyPatch",
              input: {
                filePath: "src/math.ts",
                search: "return a - b;",
                replace: "return a * b;", // wrong attempt 1
              },
            },
          ]);
        }
        if (callIndex === 2) {
          return makeToolCallStep([
            { id: "tc-3", name: "runTests", input: { reason: "Attempt 1" } },
          ]);
        }
        if (callIndex === 3) {
          return makeToolCallStep([
            {
              id: "tc-4",
              name: "applyPatch",
              input: {
                filePath: "src/math.ts",
                search: "return a * b;",
                replace: "return a + b;", // repaired attempt 2
              },
            },
          ]);
        }
        if (callIndex === 4) {
          return makeToolCallStep([
            { id: "tc-5", name: "runTests", input: { reason: "Attempt 2" } },
          ]);
        }
        return makeStopStep("Repaired patch passes tests.");
      },
    });

    const harness = createVerificationHarness({
      testHandler: (files, runIdx) => {
        const content = files.get("/home/user/repo/src/math.ts") ?? "";
        if (content.includes("return a + b;")) {
          return { exitCode: 0, stdout: "PASS src/math.test.ts", stderr: "" };
        }
        return {
          exitCode: 1,
          stdout: `FAIL attempt ${runIdx}`,
          stderr: "Expected add(2, 3) to equal 5, received 6",
        };
      },
    });

    const result = await executeFixVerificationLoop(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        sandboxClient: harness.sandboxClient,
        modelOverride: model,
      },
      { reviewId: harness.review.id, userId: harness.userId },
    );

    expect(result.verifiedPassCount).toBe(1);
    expect(result.results[0]).toMatchObject({
      verificationStatus: "verified_pass",
      attempts: 2,
      repairAttempts: 1,
    });
    expect(harness.findings[0]!.verificationStatus).toBe("verified_pass");
    expect(harness.findings[0]!.attempts).toBe(2);
    expect(harness.findings[0]!.sandboxLogs).toContain("Expected add(2, 3) to equal 5, received 6");
    expect(harness.findings[0]!.sandboxLogs).toContain("PASS src/math.test.ts");
    // The model saw the stderr from attempt 1 before issuing the repaired patch.
    expect(promptsSeen.some((p) => p.includes("Expected add(2, 3) to equal 5"))).toBe(true);
    expect(harness.killMock).toHaveBeenCalledTimes(1);
  });

  it("caps repair attempts at 3 on persistently failing tests and marks VERIFICATION_FAILED while keeping original diff", async () => {
    let patchCounter = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        patchCounter += 1;
        return makeToolCallStep([
          {
            id: `patch-${patchCounter}`,
            name: "applyPatch",
            input: {
              filePath: "src/math.ts",
              newContent: `export function add(a: number, b: number) { return a + b + ${patchCounter}; }\n`,
            },
          },
          {
            id: `test-${patchCounter}`,
            name: "runTests",
            input: { reason: `Try ${patchCounter}` },
          },
        ]);
      },
    });

    const originalDiff = "-  return a - b;\n+  return a + b;";
    const harness = createVerificationHarness({
      findings: [makeFinding({ proposedDiff: originalDiff })],
      testHandler: (_files, runIdx) => ({
        exitCode: 1,
        stdout: `FAIL run ${runIdx}`,
        stderr: `AssertionError on run ${runIdx}`,
      }),
    });

    const result = await executeFixVerificationLoop(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        sandboxClient: harness.sandboxClient,
        modelOverride: model,
      },
      { reviewId: harness.review.id, userId: harness.userId },
    );

    expect(result.verifiedPassCount).toBe(0);
    expect(result.verificationFailedCount).toBe(1);
    expect(result.results[0]).toMatchObject({
      verificationStatus: "verification_failed",
      attempts: 4, // 1 initial attempt + 3 repair attempts
      repairAttempts: 3,
    });
    expect(harness.findings[0]!.verificationStatus).toBe("verification_failed");
    expect(harness.findings[0]!.proposedDiff).toBe(originalDiff);
    expect(harness.findings[0]!.sandboxLogs).toContain("AssertionError on run 4");
    expect(harness.killMock).toHaveBeenCalledTimes(1);
  });

  it("enforces isStepCount(5) per ToolLoopAgent run and executes tool calls serially (toolCallConcurrency: 1)", async () => {
    let activeToolCalls = 0;
    let maxConcurrentToolCalls = 0;

    const baseSandbox: SandboxInstance = {
      sandboxId: "sbx_serial",
      commands: {
        run: vi.fn(async () => {
          activeToolCalls += 1;
          maxConcurrentToolCalls = Math.max(maxConcurrentToolCalls, activeToolCalls);
          await new Promise((r) => setTimeout(r, 10));
          activeToolCalls -= 1;
          return { exitCode: 1, stdout: "FAIL", stderr: "still failing" };
        }),
      },
      files: {
        read: vi.fn(async () => {
          activeToolCalls += 1;
          maxConcurrentToolCalls = Math.max(maxConcurrentToolCalls, activeToolCalls);
          await new Promise((r) => setTimeout(r, 10));
          activeToolCalls -= 1;
          return "export const x = 1;\n";
        }),
        write: vi.fn(async () => {
          activeToolCalls += 1;
          maxConcurrentToolCalls = Math.max(maxConcurrentToolCalls, activeToolCalls);
          await new Promise((r) => setTimeout(r, 10));
          activeToolCalls -= 1;
        }),
      },
      kill: vi.fn(async () => true),
    };

    const state: VerificationLoopState = {
      patchedFiles: new Map(),
      hasAppliedPatch: false,
      hasPassedTestsSinceLastPatch: false,
      patchTestRuns: 0,
      repairAttempts: 0,
      testRuns: [],
      lastPatchError: null,
      notes: [],
    };

    const tools = createSandboxVerificationTools({
      sandbox: baseSandbox,
      workdir: "/home/user/repo",
      testCommand: "pnpm test",
      knownSecrets: [],
      maxRepairAttempts: 3,
      state,
    });

    let callNum = 0;
    const infiniteToolModel = new MockLanguageModelV4({
      doGenerate: async () => {
        callNum += 1;
        return makeToolCallStep([
          { id: `r-${callNum}`, name: "readFile", input: { filePath: "src/x.ts" } },
          {
            id: `p-${callNum}`,
            name: "applyPatch",
            input: { filePath: "src/x.ts", search: "x = 1", replace: `x = ${callNum + 1}` },
          },
          { id: `t-${callNum}`, name: "runTests", input: { reason: "check" } },
        ]);
      },
    });

    const agent = createFixVerificationAgent({
      model: infiniteToolModel,
      tools,
    });

    expect(agent.settings.toolCallConcurrency).toBe(VERIFICATION_TOOL_CONCURRENCY);
    expect(VERIFICATION_MAX_STEPS).toBe(5);

    const generation = await agent.generate({ prompt: "Verify fix" });
    expect(generation.steps).toHaveLength(5);
    expect(infiniteToolModel.doGenerateCalls).toHaveLength(5);
    expect(maxConcurrentToolCalls).toBe(1);
  });

  it("always kills the sandbox in finally even when an unexpected error is thrown mid-verification", async () => {
    let sawToolError = false;
    const model = new MockLanguageModelV4({
      doGenerate: async (opts) => {
        const serialized = JSON.stringify(opts.prompt);
        if (serialized.includes("E2B command stream crashed")) {
          sawToolError = true;
          return makeStopStep("Test runner crashed in sandbox.");
        }
        return makeToolCallStep([
          {
            id: "tc-1",
            name: "applyPatch",
            input: {
              filePath: "src/math.ts",
              search: "return a - b;",
              replace: "return a + b;",
            },
          },
          { id: "tc-2", name: "runTests", input: {} },
        ]);
      },
    });

    const harness = createVerificationHarness({
      throwOnTestRun: new Error("E2B command stream crashed"),
      modelOverride: model,
    });

    const result = await executeFixVerificationLoop(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        sandboxClient: harness.sandboxClient,
        modelOverride: model,
      },
      { reviewId: harness.review.id, userId: harness.userId },
    );

    expect(sawToolError).toBe(true);
    expect(result.verificationFailedCount).toBe(1);
    expect(harness.findings[0]!.verificationStatus).toBe("verification_failed");
    expect(harness.findings[0]!.sandboxLogs).toContain("E2B command stream crashed");
    expect(result.teardown).toMatchObject({ attempted: true, killed: true });
    expect(harness.killMock).toHaveBeenCalledTimes(1);
  });

  it("executeVerifyReviewFindings runs Inngest steps and handles missing E2B key as NonRetriableError without corrupting review", async () => {
    const stepCalls: string[] = [];
    const step: StepRunnerLike = {
      run: vi.fn(async (id, fn) => {
        stepCalls.push(id);
        return fn();
      }) as StepRunnerLike["run"],
    };

    const missingE2bHarness = createVerificationHarness({ e2bKey: null });
    await expect(
      executeVerifyReviewFindings(
        {
          repoStore: missingE2bHarness.repoStore,
          reviewStore: missingE2bHarness.reviewStore,
          credRepo: missingE2bHarness.credRepo,
          prefRepo: missingE2bHarness.prefRepo,
          sandboxClient: missingE2bHarness.sandboxClient,
        },
        {
          event: {
            name: "review/verification.requested",
            data: {
              reviewId: missingE2bHarness.review.id,
              repoId: missingE2bHarness.repo.id,
              userId: missingE2bHarness.userId,
            },
          },
          step,
        },
      ),
    ).rejects.toBeInstanceOf(NonRetriableError);

    expect(stepCalls).toEqual([
      "load-review-and-findings",
      "resolve-verification-credentials",
    ]);
    expect(missingE2bHarness.createSandboxMock).not.toHaveBeenCalled();
    expect(missingE2bHarness.findings[0]!.verificationStatus).toBe("skipped");
    expect(missingE2bHarness.review.status).toBe("completed");
  });

  it("times out slow verification agent calls, kills sandbox, logs structured timeout, and redacts secrets", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const hangingModel = new MockLanguageModelV4({
      doGenerate: async () => new Promise(() => {}),
    });

    const harness = createVerificationHarness({
      llmKey: "sk-proj-verify-timeout-secret-123",
      e2bKey: "e2b_verify_timeout_secret_123",
    });

    const result = await executeFixVerificationLoop(
      {
        repoStore: harness.repoStore,
        reviewStore: harness.reviewStore,
        credRepo: harness.credRepo,
        prefRepo: harness.prefRepo,
        sandboxClient: harness.sandboxClient,
        modelOverride: hangingModel,
      },
      {
        reviewId: harness.review.id,
        userId: harness.userId,
        agentTimeoutMs: 25,
      },
    );

    expect(result.verificationFailedCount).toBe(1);
    expect(harness.findings[0]!.verificationStatus).toBe("verification_failed");
    expect(harness.findings[0]!.sandboxLogs).toContain("timed out");
    expect(harness.findings[0]!.sandboxLogs).not.toContain(
      "sk-proj-verify-timeout-secret-123",
    );
    expect(harness.findings[0]!.sandboxLogs).not.toContain(
      "e2b_verify_timeout_secret_123",
    );
    expect(harness.killMock).toHaveBeenCalledTimes(1);

    const loggedErrors = errorSpy.mock.calls.flat().join("\n");
    expect(loggedErrors).toContain("sandbox.verification_llm_timeout");
    expect(loggedErrors).not.toContain("sk-proj-verify-timeout-secret-123");
    expect(loggedErrors).not.toContain("e2b_verify_timeout_secret_123");

    errorSpy.mockRestore();
    infoSpy.mockRestore();
  });
});
