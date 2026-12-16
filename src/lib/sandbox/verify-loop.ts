import {
  APICallError,
  isStepCount,
  tool,
  ToolLoopAgent,
  type LanguageModel,
} from "ai";
import { z } from "zod";
import type { VerificationStatus } from "@/db/schema";
import type { AiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import { resolveActiveLlmConfig } from "@/lib/credentials/preferences-service";
import { providerDefinition, type LlmProvider } from "@/lib/credentials/providers";
import type { CredentialRepository } from "@/lib/credentials/repository";
import { resolveProviderCredential } from "@/lib/credentials/service";
import { getDemoRepoConfig, getDemoSeedFiles } from "@/lib/demo/seed-repo";
import type { GitHubAppClient } from "@/lib/github/client";
import type { StepRunnerLike } from "@/lib/inngest/functions/reindex-repo";
import { logEvent } from "@/lib/logging";
import type { RepoStore } from "@/lib/repos/repository";
import { RepositoryNotFoundError } from "@/lib/repos/service";
import { isTimeoutError, withTimeout } from "@/lib/resilience";
import {
  createLanguageModel,
  isAuthStatusError,
  LlmCallError,
  LlmProviderKeyError,
  MissingLlmKeyError,
  ReviewNotFoundError,
} from "@/lib/reviews/agent";
import type {
  ReviewFindingRecord,
  ReviewStore,
} from "@/lib/reviews/repository";
import { SandboxAuthError, type SandboxClient, type SandboxInstance } from "./client";
import {
  MissingE2bKeyError,
  prepareSandboxRepository,
  runSandboxTestCommand,
  SandboxStageError,
  type SandboxTeardownResult,
  type SandboxTestRunResult,
  withE2bSandbox,
} from "./harness";
import {
  applyPatchToContent,
  buildUnifiedDiff,
  normalizeRelativeRepoPath,
  resolveSandboxPath,
  SandboxPathError,
} from "./patch";
import {
  formatSandboxOutput,
  getRuntimeKnownSecrets,
  redactSecrets,
  sanitizeErrorMessage,
} from "./redact";

export const VERIFICATION_MAX_STEPS = 5;
export const VERIFICATION_TOOL_CONCURRENCY = 1;
export const DEFAULT_MAX_REPAIR_ATTEMPTS = 3;
export const VERIFICATION_AGENT_TIMEOUT_MS = 60_000;
const MAX_READ_FILE_CHARS = 24_000;
const MAX_SAVED_LOGS_CHARS = 32_000;

export const VERIFICATION_SYSTEM_PROMPT = [
  "You are PatchPilot's automated fix verification engineer running inside an isolated E2B sandbox.",
  "Your job is to verify and, if necessary, repair a proposed bug fix so the repository's test suite passes.",
  "Always follow this sequence:",
  "1. Call readFile to inspect the exact current contents of the target file (and related test files if helpful).",
  "2. Apply a clean, minimal fix using applyPatch.",
  "3. Call runTests to execute the repository test suite.",
  "4. If runTests fails, inspect stdout/stderr carefully, diagnose the failure, repair the patch with applyPatch, and re-run runTests.",
  "Never modify tests just to silence a failing assertion unless the test itself is broken by the original bug's wrong signature.",
  "Stop once runTests passes after your latest patch.",
].join(" ");

export function isVerificationEligibleFinding(
  finding: Pick<ReviewFindingRecord, "severity" | "category" | "proposedDiff">,
): boolean {
  if (finding.severity !== "critical" && finding.severity !== "high") {
    return false;
  }
  if (finding.category === "architecture") {
    return false;
  }
  return Boolean(finding.proposedDiff && finding.proposedDiff.trim().length > 0);
}

export function partitionVerificationFindings(
  findings: readonly ReviewFindingRecord[],
): {
  eligible: ReviewFindingRecord[];
  skipped: ReviewFindingRecord[];
} {
  const eligible: ReviewFindingRecord[] = [];
  const skipped: ReviewFindingRecord[] = [];

  for (const finding of findings) {
    if (isVerificationEligibleFinding(finding)) {
      eligible.push(finding);
    } else {
      skipped.push(finding);
    }
  }

  return { eligible, skipped };
}

export type RecordedTestAttempt = {
  attempt: number;
  status: SandboxTestRunResult["status"];
  exitCode: number | null;
  command: string | null;
  stdout: string;
  stderr: string;
  logs: string;
  durationMs: number;
};

export type VerificationLoopState = {
  patchedFiles: Map<string, { original: string; current: string }>;
  hasAppliedPatch: boolean;
  hasPassedTestsSinceLastPatch: boolean;
  patchTestRuns: number;
  repairAttempts: number;
  testRuns: RecordedTestAttempt[];
  lastPatchError: string | null;
  notes: string[];
};

export function createSandboxVerificationTools(options: {
  sandbox: SandboxInstance;
  workdir: string;
  testCommand: string;
  knownSecrets: readonly (string | null | undefined)[];
  maxRepairAttempts: number;
  commandTimeoutMs?: number;
  now?: () => number;
  state: VerificationLoopState;
}) {
  const maxTotalPatchTestRuns = 1 + options.maxRepairAttempts;

  const readFile = tool({
    description:
      "Read a file inside the cloned repository sandbox. Optionally specify 1-based startLine and endLine.",
    inputSchema: z.object({
      filePath: z
        .string()
        .trim()
        .min(1)
        .describe("Repository-relative path of the file to read."),
      startLine: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe("Optional 1-based starting line number."),
      endLine: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe("Optional 1-based ending line number."),
    }),
    execute: async ({ filePath, startLine, endLine }) => {
      let absPath: string;
      try {
        absPath = resolveSandboxPath(options.workdir, filePath);
      } catch (error) {
        return {
          ok: false as const,
          error:
            error instanceof SandboxPathError
              ? error.message
              : "Invalid file path.",
        };
      }

      try {
        const raw = await options.sandbox.files.read(absPath);
        const normalized = raw.replace(/\r\n/g, "\n");
        const lines = normalized.split("\n");
        const fromLine = Math.max(1, startLine ?? 1);
        const toLine = Math.min(lines.length, endLine ?? lines.length);
        const selected =
          fromLine <= toLine
            ? lines.slice(fromLine - 1, toLine).join("\n")
            : "";

        const redacted = redactSecrets(selected, options.knownSecrets);
        const truncated =
          redacted.length > MAX_READ_FILE_CHARS
            ? `${redacted.slice(0, MAX_READ_FILE_CHARS)}\n...[truncated]...`
            : redacted;

        return {
          ok: true as const,
          filePath: normalizeRelativeRepoPath(filePath),
          totalLines: lines.length,
          startLine: fromLine,
          endLine: toLine,
          content: truncated,
        };
      } catch (error) {
        const message = redactSecrets(
          error instanceof Error ? error.message : "Could not read file.",
          options.knownSecrets,
        );
        return { ok: false as const, error: message };
      }
    },
  });

  const applyPatch = tool({
    description:
      "Apply a code fix to a repository file inside the sandbox using either a unifiedDiff, an exact search/replace pair, or full newContent.",
    inputSchema: z.object({
      filePath: z
        .string()
        .trim()
        .min(1)
        .describe("Repository-relative path of the file to modify."),
      unifiedDiff: z
        .string()
        .optional()
        .describe("Unified diff containing @@ hunk headers."),
      search: z
        .string()
        .optional()
        .describe("Exact existing code snippet to replace."),
      replace: z
        .string()
        .optional()
        .describe("Replacement code for the matched `search` snippet."),
      replaceAll: z
        .boolean()
        .optional()
        .describe("Replace every occurrence of `search` instead of requiring uniqueness."),
      newContent: z
        .string()
        .optional()
        .describe("Full updated file contents when search/replace or unifiedDiff is impractical."),
    }),
    execute: async ({
      filePath,
      unifiedDiff,
      search,
      replace,
      replaceAll,
      newContent,
    }) => {
      let absPath: string;
      try {
        absPath = resolveSandboxPath(options.workdir, filePath);
      } catch (error) {
        const message =
          error instanceof SandboxPathError
            ? error.message
            : "Invalid file path.";
        options.state.lastPatchError = message;
        return { ok: false as const, error: message };
      }

      const relPath = normalizeRelativeRepoPath(filePath);
      let currentContent = "";
      try {
        currentContent = await options.sandbox.files.read(absPath);
      } catch (error) {
        if (typeof newContent !== "string") {
          const message = redactSecrets(
            error instanceof Error
              ? error.message
              : `Could not read ${relPath} before patching.`,
            options.knownSecrets,
          );
          options.state.lastPatchError = message;
          return { ok: false as const, error: message };
        }
      }

      const applied = applyPatchToContent(currentContent, {
        unifiedDiff,
        search,
        replace,
        replaceAll,
        newContent,
      });

      if (!applied.ok) {
        options.state.lastPatchError = applied.error;
        return { ok: false as const, error: applied.error };
      }

      try {
        await options.sandbox.files.write(absPath, applied.content);
      } catch (error) {
        const message = redactSecrets(
          error instanceof Error ? error.message : "Failed to write patched file.",
          options.knownSecrets,
        );
        options.state.lastPatchError = message;
        return { ok: false as const, error: message };
      }

      const existingSnapshot = options.state.patchedFiles.get(relPath);
      options.state.patchedFiles.set(relPath, {
        original: existingSnapshot ? existingSnapshot.original : currentContent,
        current: applied.content,
      });
      options.state.hasAppliedPatch = true;
      options.state.hasPassedTestsSinceLastPatch = false;
      options.state.lastPatchError = null;

      return {
        ok: true as const,
        filePath: relPath,
        method: applied.method,
      };
    },
  });

  const runTests = tool({
    description:
      "Execute the repository test suite inside the sandbox and return exitCode, redacted stdout, and stderr.",
    inputSchema: z.object({
      reason: z
        .string()
        .optional()
        .describe("Short note describing what change is being verified."),
    }),
    execute: async () => {
      if (
        options.state.hasAppliedPatch &&
        options.state.patchTestRuns >= maxTotalPatchTestRuns
      ) {
        return {
          ok: false as const,
          status: "budget_exhausted" as const,
          exitCode: null,
          stdout: "",
          stderr: "",
          error: `Maximum repair attempts (${options.maxRepairAttempts}) reached.`,
        };
      }

      let runResult: SandboxTestRunResult;
      try {
        runResult = await runSandboxTestCommand(options.sandbox, {
          workdir: options.workdir,
          command: options.testCommand,
          timeoutMs: options.commandTimeoutMs,
          knownSecrets: options.knownSecrets,
          now: options.now,
        });
      } catch (error) {
        if (error instanceof SandboxAuthError) {
          throw error;
        }
        const message = redactSecrets(
          error instanceof Error ? error.message : "Test execution failed.",
          options.knownSecrets,
        );
        options.state.notes.push(`Test execution error: ${message}`);
        return {
          ok: false as const,
          status: "error" as const,
          exitCode: null,
          command: options.testCommand,
          stdout: "",
          stderr: "",
          error: message,
        };
      }

      const attemptNumber = options.state.testRuns.length + 1;
      options.state.testRuns.push({
        attempt: attemptNumber,
        status: runResult.status,
        exitCode: runResult.exitCode,
        command: runResult.command,
        stdout: runResult.stdout,
        stderr: runResult.stderr,
        logs: runResult.logs,
        durationMs: runResult.durationMs,
      });

      if (options.state.hasAppliedPatch) {
        options.state.patchTestRuns += 1;
        if (options.state.patchTestRuns > 1) {
          options.state.repairAttempts += 1;
        }
        if (runResult.status === "passed") {
          options.state.hasPassedTestsSinceLastPatch = true;
        } else {
          options.state.hasPassedTestsSinceLastPatch = false;
        }
      }

      return {
        ok: runResult.status === "passed",
        status: runResult.status,
        exitCode: runResult.exitCode,
        command: runResult.command,
        stdout: runResult.stdout,
        stderr: runResult.stderr,
        durationMs: runResult.durationMs,
      };
    },
  });

  return { readFile, applyPatch, runTests };
}

export type SandboxVerificationTools = ReturnType<
  typeof createSandboxVerificationTools
>;

export function createFixVerificationAgent(options: {
  model: LanguageModel;
  tools: SandboxVerificationTools;
  instructions?: string;
  timeoutMs?: number;
}) {
  return new ToolLoopAgent({
    model: options.model,
    instructions: options.instructions ?? VERIFICATION_SYSTEM_PROMPT,
    tools: options.tools,
    stopWhen: isStepCount(VERIFICATION_MAX_STEPS),
    toolCallConcurrency: VERIFICATION_TOOL_CONCURRENCY,
    timeout: options.timeoutMs ?? VERIFICATION_AGENT_TIMEOUT_MS,
  });
}

export type VerificationAgentRunner = (input: {
  prompt: string;
  tools: SandboxVerificationTools;
  iteration: number;
  provider: LlmProvider;
  model: string;
  apiKey: string;
}) => Promise<{ totalTokens?: number | null }>;

export function buildInitialVerificationPrompt(input: {
  repoFullName: string;
  branch: string;
  testCommand: string;
  finding: ReviewFindingRecord;
  knownSecrets?: readonly (string | null | undefined)[];
}): string {
  const prompt = [
    `Repository: ${input.repoFullName} (branch: ${input.branch})`,
    `Test command: ${input.testCommand}`,
    "",
    "Review finding to fix and verify:",
    `- File: ${input.finding.filePath}`,
    `- Lines: ${input.finding.startLine}-${input.finding.endLine}`,
    `- Severity: ${input.finding.severity}`,
    `- Category: ${input.finding.category}`,
    `- Title: ${input.finding.title}`,
    `- Explanation: ${input.finding.explanation}`,
    "",
    "Suggested patch from review:",
    "```diff",
    input.finding.proposedDiff ?? "",
    "```",
    "",
    "Read the target file, apply a clean fix using applyPatch, and run runTests. If tests fail, inspect stdout/stderr and repair the patch.",
  ].join("\n");

  return redactSecrets(prompt, input.knownSecrets);
}

export function buildRepairVerificationPrompt(input: {
  repoFullName: string;
  branch: string;
  testCommand: string;
  finding: ReviewFindingRecord;
  lastTestRun: RecordedTestAttempt | null;
  lastPatchError: string | null;
  currentDiff: string;
  remainingRepairs: number;
  knownSecrets?: readonly (string | null | undefined)[];
}): string {
  const parts = [
    `Repository: ${input.repoFullName} (branch: ${input.branch})`,
    `Finding: ${input.finding.title} (${input.finding.filePath}:${input.finding.startLine}-${input.finding.endLine})`,
    `Remaining repair attempts: ${input.remainingRepairs}`,
  ];

  if (input.lastPatchError) {
    parts.push("", `Last applyPatch error: ${input.lastPatchError}`);
  }

  if (input.lastTestRun) {
    parts.push(
      "",
      `Previous test run failed (command: ${input.lastTestRun.command ?? input.testCommand}, exitCode: ${input.lastTestRun.exitCode ?? "null"}).`,
      "Redacted test output:",
      input.lastTestRun.logs || "(no stdout/stderr captured)",
    );
  } else {
    parts.push(
      "",
      "No passing test run was completed after applying a patch yet.",
    );
  }

  if (input.currentDiff) {
    parts.push("", "Current working diff in sandbox:", "```diff", input.currentDiff, "```");
  }

  parts.push(
    "",
    "Diagnose the failure from stderr/stdout, update the fix with applyPatch, and re-run runTests.",
  );

  return redactSecrets(parts.join("\n"), input.knownSecrets);
}

function buildSnapshotUnifiedDiff(
  patchedFiles: VerificationLoopState["patchedFiles"],
): string {
  const diffs: string[] = [];
  for (const [filePath, snapshot] of patchedFiles.entries()) {
    const diff = buildUnifiedDiff(filePath, snapshot.original, snapshot.current);
    if (diff) {
      diffs.push(diff);
    }
  }
  return diffs.join("\n\n");
}

async function captureSandboxUnifiedDiff(
  sandbox: SandboxInstance,
  workdir: string,
  state: VerificationLoopState,
  knownSecrets: readonly (string | null | undefined)[],
): Promise<string> {
  const snapshotDiff = buildSnapshotUnifiedDiff(state.patchedFiles);

  try {
    const gitRes = await sandbox.commands.run("git add -N . && git diff", {
      cwd: workdir,
      timeoutMs: 15_000,
    });
    const trimmed = gitRes.stdout.trim();
    if (
      gitRes.exitCode === 0 &&
      trimmed.length > 0 &&
      (trimmed.includes("diff --git ") || trimmed.includes("--- "))
    ) {
      return redactSecrets(trimmed, knownSecrets);
    }
  } catch {
    // Fall back to snapshot-computed unified diff if git is unavailable.
  }

  return redactSecrets(snapshotDiff, knownSecrets);
}

export function formatVerificationLogs(
  state: VerificationLoopState,
  knownSecrets: readonly (string | null | undefined)[],
): string {
  const sections: string[] = [];

  for (const run of state.testRuns) {
    const header = `=== Test Attempt ${run.attempt} (${run.status.toUpperCase()}, exit=${run.exitCode ?? "null"}, ${run.durationMs}ms) ===`;
    const body =
      run.logs.trim() ||
      formatSandboxOutput(run.stdout, run.stderr, { knownSecrets });
    sections.push(body ? `${header}\n${body}` : header);
  }

  if (state.lastPatchError) {
    sections.push(
      `=== Patch Error ===\n${redactSecrets(state.lastPatchError, knownSecrets)}`,
    );
  }

  for (const note of state.notes) {
    sections.push(redactSecrets(note, knownSecrets));
  }

  const combined = redactSecrets(sections.join("\n\n"), knownSecrets);
  if (combined.length <= MAX_SAVED_LOGS_CHARS) {
    return combined;
  }

  const headSize = Math.floor(MAX_SAVED_LOGS_CHARS * 0.3);
  const tailSize = MAX_SAVED_LOGS_CHARS - headSize - 64;
  return `${combined.slice(0, headSize)}\n\n...[truncated ${
    combined.length - headSize - tailSize
  } chars]...\n\n${combined.slice(combined.length - tailSize)}`;
}

export type VerifySingleFindingInput = {
  finding: ReviewFindingRecord;
  repoFullName: string;
  branch: string;
  workdir: string;
  testCommand: string;
  llmProvider: LlmProvider;
  llmModel: string;
  llmApiKey: string;
  knownSecrets: readonly (string | null | undefined)[];
  maxRepairAttempts?: number;
  commandTimeoutMs?: number;
  agentTimeoutMs?: number;
  modelOverride?: LanguageModel;
  runVerificationAgent?: VerificationAgentRunner;
  now?: () => number;
};

export type VerifySingleFindingResult = {
  findingId: string;
  verificationStatus: Extract<
    VerificationStatus,
    "verified_pass" | "verification_failed"
  >;
  proposedDiff: string | null;
  sandboxLogs: string;
  attempts: number;
  repairAttempts: number;
  totalTokens: number;
};

/**
 * Runs the ToolLoopAgent self-correction verification loop for a single
 * critical/high fixable finding inside an already-prepared sandbox.
 */
export async function verifyFindingInSandbox(
  sandbox: SandboxInstance,
  input: VerifySingleFindingInput,
): Promise<VerifySingleFindingResult> {
  const maxRepairAttempts =
    input.maxRepairAttempts ?? DEFAULT_MAX_REPAIR_ATTEMPTS;
  const maxIterations = 1 + maxRepairAttempts;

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
    sandbox,
    workdir: input.workdir,
    testCommand: input.testCommand,
    knownSecrets: input.knownSecrets,
    maxRepairAttempts,
    commandTimeoutMs: input.commandTimeoutMs,
    now: input.now,
    state,
  });

  const effectiveAgentTimeoutMs =
    input.agentTimeoutMs ?? VERIFICATION_AGENT_TIMEOUT_MS;

  const runner: VerificationAgentRunner =
    input.runVerificationAgent ??
    (async ({ prompt, tools: activeTools, provider, model, apiKey }) => {
      const languageModel =
        input.modelOverride ?? createLanguageModel(provider, model, apiKey);
      const agent = createFixVerificationAgent({
        model: languageModel,
        tools: activeTools,
        timeoutMs: effectiveAgentTimeoutMs,
      });
      const providerLabel = providerDefinition(provider).label;

      try {
        const result = await withTimeout(
          "llm",
          `${provider}_verification`,
          effectiveAgentTimeoutMs,
          (signal) =>
            agent.generate({
              prompt,
              abortSignal: signal,
              timeout: effectiveAgentTimeoutMs,
            }),
        );
        return {
          totalTokens: result.totalUsage?.totalTokens ?? result.usage?.totalTokens ?? 0,
        };
      } catch (error) {
        if (error instanceof LlmProviderKeyError || error instanceof LlmCallError) {
          throw error;
        }
        if (
          APICallError.isInstance(error) &&
          typeof error.statusCode === "number" &&
          isAuthStatusError(provider, error.statusCode)
        ) {
          logVerificationEvent(
            "error",
            "sandbox.verification_llm_error",
            {
              findingId: input.finding.id,
              provider,
              model,
              status: error.statusCode,
              code: "auth",
              timedOut: false,
            },
            input.knownSecrets,
          );
          throw new LlmProviderKeyError(provider, error.statusCode);
        }
        if (isTimeoutError(error)) {
          logVerificationEvent(
            "error",
            "sandbox.verification_llm_timeout",
            {
              findingId: input.finding.id,
              provider,
              model,
              status: 504,
              code: "timeout",
              timeoutMs: effectiveAgentTimeoutMs,
              timedOut: true,
            },
            input.knownSecrets,
          );
          throw new LlmCallError(
            provider,
            `${providerLabel} verification agent timed out after ${effectiveAgentTimeoutMs}ms.`,
            { status: 504, code: "timeout" },
          );
        }
        const status =
          APICallError.isInstance(error) && typeof error.statusCode === "number"
            ? error.statusCode
            : 502;
        const code = status === 429 ? "rate_limit" : "provider_error";
        logVerificationEvent(
          "error",
          "sandbox.verification_llm_error",
          {
            findingId: input.finding.id,
            provider,
            model,
            status,
            code,
            timedOut: false,
          },
          input.knownSecrets,
        );
        throw new LlmCallError(
          provider,
          `${providerLabel} verification agent failed (HTTP ${status}).`,
          { status: status >= 500 ? 502 : status, code },
        );
      }
    });

  let totalTokens = 0;

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    if (state.hasAppliedPatch && state.hasPassedTestsSinceLastPatch) {
      break;
    }
    if (state.patchTestRuns >= maxIterations) {
      break;
    }

    const currentDiff = buildSnapshotUnifiedDiff(state.patchedFiles);
    const lastTestRun =
      state.testRuns.length > 0
        ? state.testRuns[state.testRuns.length - 1]!
        : null;

    const prompt =
      iteration === 0
        ? buildInitialVerificationPrompt({
            repoFullName: input.repoFullName,
            branch: input.branch,
            testCommand: input.testCommand,
            finding: input.finding,
            knownSecrets: input.knownSecrets,
          })
        : buildRepairVerificationPrompt({
            repoFullName: input.repoFullName,
            branch: input.branch,
            testCommand: input.testCommand,
            finding: input.finding,
            lastTestRun,
            lastPatchError: state.lastPatchError,
            currentDiff,
            remainingRepairs: Math.max(
              0,
              maxRepairAttempts - state.repairAttempts,
            ),
            knownSecrets: input.knownSecrets,
          });

    try {
      const runOutcome = await runner({
        prompt,
        tools,
        iteration,
        provider: input.llmProvider,
        model: input.llmModel,
        apiKey: input.llmApiKey,
      });
      if (
        typeof runOutcome?.totalTokens === "number" &&
        Number.isFinite(runOutcome.totalTokens)
      ) {
        totalTokens += Math.max(0, Math.round(runOutcome.totalTokens));
      }
    } catch (error) {
      if (error instanceof LlmProviderKeyError) {
        throw error;
      }
      const message = sanitizeErrorMessage(
        error,
        "Verification agent failed.",
        input.knownSecrets,
      );
      state.notes.push(`Agent iteration ${iteration + 1} error: ${message}`);
      break;
    }

    if (state.hasAppliedPatch && state.hasPassedTestsSinceLastPatch) {
      break;
    }
  }

  let verifiedDiff = "";
  if (state.hasAppliedPatch && state.hasPassedTestsSinceLastPatch) {
    verifiedDiff = await captureSandboxUnifiedDiff(
      sandbox,
      input.workdir,
      state,
      input.knownSecrets,
    );
    if (!verifiedDiff.trim()) {
      state.notes.push(
        "Patch produced an empty diff; marking verification as failed.",
      );
    }
  }

  const passed =
    state.hasAppliedPatch &&
    state.hasPassedTestsSinceLastPatch &&
    verifiedDiff.trim().length > 0;

  if (!passed && state.testRuns.length === 0 && state.notes.length === 0) {
    state.notes.push(
      "Verification did not produce a passing patch and test run within the allowed step/attempt budget.",
    );
  }

  const attempts =
    state.patchTestRuns > 0 ? state.patchTestRuns : state.testRuns.length;

  return {
    findingId: input.finding.id,
    verificationStatus: passed ? "verified_pass" : "verification_failed",
    proposedDiff: passed ? verifiedDiff : input.finding.proposedDiff,
    sandboxLogs:
      formatVerificationLogs(state, input.knownSecrets) ||
      "Verification failed without captured sandbox output.",
    attempts,
    repairAttempts: state.repairAttempts,
    totalTokens,
  };
}

export type FixVerificationDeps = {
  repoStore: Pick<RepoStore, "findRepositoryById">;
  reviewStore: Pick<
    ReviewStore,
    "findById" | "listFindingsByReview" | "updateFindingVerification"
  >;
  credRepo: CredentialRepository;
  prefRepo: AiPreferencesRepository;
  githubClient?: Pick<GitHubAppClient, "createInstallationToken">;
  sandboxClient?: SandboxClient;
  modelOverride?: LanguageModel;
  runVerificationAgent?: VerificationAgentRunner;
  now?: () => number;
};

export type RunFixVerificationInput = {
  reviewId: string;
  userId: string;
  allowPlatformFallback?: boolean;
  installCommand?: string | null;
  testCommand?: string | null;
  maxRepairAttempts?: number;
  sandboxTimeoutMs?: number;
  commandTimeoutMs?: number;
  agentTimeoutMs?: number;
};

export type RunFixVerificationResult = {
  reviewId: string;
  repoId: string;
  sandboxId: string | null;
  teardown: SandboxTeardownResult | null;
  results: VerifySingleFindingResult[];
  verifiedPassCount: number;
  verificationFailedCount: number;
  skippedCount: number;
  totalTokens: number;
};

function logVerificationEvent(
  level: "info" | "warn" | "error",
  event: string,
  meta: Record<string, unknown>,
  knownSecrets: readonly (string | null | undefined)[] = [],
): void {
  logEvent(level, event, meta, knownSecrets);
}

const inlineStepRunner: StepRunnerLike = {
  run: async (_id, fn) => fn(),
};

export function isPermanentVerificationError(error: unknown): boolean {
  return (
    error instanceof MissingE2bKeyError ||
    error instanceof MissingLlmKeyError ||
    error instanceof SandboxAuthError ||
    error instanceof LlmProviderKeyError ||
    error instanceof ReviewNotFoundError ||
    error instanceof RepositoryNotFoundError
  );
}

/**
 * Orchestrates the verified fix loop for a completed PR review:
 * - Filters to critical/high fixable findings (marking others `skipped`).
 * - Spins up an E2B sandbox with the user's BYOK E2B key (or platform fallback in demo mode).
 * - Clones the PR branch, installs deps, runs the ToolLoopAgent self-correction loop,
 *   persists `verified_pass` / `verification_failed` + exact unified diff + redacted logs.
 * - Always tears down the sandbox in `finally`.
 */
export async function executeFixVerificationLoop(
  deps: FixVerificationDeps,
  input: RunFixVerificationInput,
  options: {
    step?: StepRunnerLike;
  } = {},
): Promise<RunFixVerificationResult> {
  const step = options.step ?? inlineStepRunner;

  const loaded = await step.run("load-review-and-findings", async () => {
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

    const findings = await deps.reviewStore.listFindingsByReview(review.id);
    const { eligible, skipped } = partitionVerificationFindings(findings);

    return {
      review,
      repo,
      eligible,
      skipped,
    };
  });

  if (loaded.skipped.length > 0) {
    await step.run("mark-skipped-findings", async () => {
      for (const finding of loaded.skipped) {
        if (finding.verificationStatus === "pending") {
          await deps.reviewStore.updateFindingVerification({
            findingId: finding.id,
            verificationStatus: "skipped",
            attempts: 0,
          });
        }
      }
    });
  }

  if (loaded.eligible.length === 0) {
    return {
      reviewId: loaded.review.id,
      repoId: loaded.repo.id,
      sandboxId: null,
      teardown: null,
      results: [],
      verifiedPassCount: 0,
      verificationFailedCount: 0,
      skippedCount: loaded.skipped.length,
      totalTokens: 0,
    };
  }

  const credentials = await step.run(
    "resolve-verification-credentials",
    async () => {
      const llmConfig = await resolveActiveLlmConfig(
        deps.credRepo,
        deps.prefRepo,
        input.userId,
        { allowPlatformFallback: input.allowPlatformFallback },
      );
      if (!llmConfig.apiKey) {
        throw new MissingLlmKeyError(llmConfig.llmProvider, llmConfig.llmModel);
      }

      const e2bConfig = await resolveProviderCredential(
        deps.credRepo,
        input.userId,
        "e2b",
        { allowPlatformFallback: input.allowPlatformFallback },
      );
      if (!e2bConfig.apiKey || e2bConfig.source === "none") {
        throw new MissingE2bKeyError();
      }

      let githubToken: string | null = null;
      if (
        loaded.repo.installationId &&
        deps.githubClient?.createInstallationToken
      ) {
        githubToken = await deps.githubClient.createInstallationToken(
          loaded.repo.installationId,
        );
      }

      return {
        llmProvider: llmConfig.llmProvider,
        llmModel: llmConfig.llmModel,
        llmApiKey: llmConfig.apiKey,
        e2bApiKey: e2bConfig.apiKey,
        githubToken,
      };
    },
  );

  const knownSecrets = [
    credentials.e2bApiKey,
    credentials.llmApiKey,
    credentials.githubToken,
    ...getRuntimeKnownSecrets(),
  ];
  const branch = loaded.review.headBranch?.trim() || loaded.repo.defaultBranch;
  const repoFullName = `${loaded.repo.owner}/${loaded.repo.name}`;
  const useDemoSeedFiles =
    Boolean(loaded.repo.isDemo) && !getDemoRepoConfig().useRemoteGithubClone;

  const execution = await step.run("run-sandbox-verification", async () => {
    const teardown: SandboxTeardownResult = {
      attempted: false,
      killed: false,
      durationMs: 0,
      error: null,
    };

    const outer = await withE2bSandbox(
      {
        credRepo: deps.credRepo,
        sandboxClient: deps.sandboxClient,
        now: deps.now,
      },
      {
        userId: input.userId,
        apiKey: credentials.e2bApiKey,
        allowPlatformFallback: input.allowPlatformFallback,
        timeoutMs: input.sandboxTimeoutMs,
        metadata: {
          repo: repoFullName,
          branch,
          reviewId: loaded.review.id,
        },
        onTeardown: (result) => {
          Object.assign(teardown, result);
        },
      },
      async (sandbox) => {
        let prepared;
        try {
          prepared = await prepareSandboxRepository(sandbox, {
            owner: loaded.repo.owner,
            name: loaded.repo.name,
            branch,
            githubToken: credentials.githubToken,
            ...(useDemoSeedFiles ? { seedFiles: getDemoSeedFiles() } : {}),
            installCommand: input.installCommand,
            testCommand: input.testCommand,
            knownSecrets,
            commandTimeoutMs: input.commandTimeoutMs,
            now: deps.now,
          });
        } catch (error) {
          if (error instanceof SandboxStageError) {
            const failureLogs = redactSecrets(
              [error.message, error.logs].filter(Boolean).join("\n\n"),
              knownSecrets,
            );
            const failedResults: VerifySingleFindingResult[] = [];
            for (const finding of loaded.eligible) {
              await deps.reviewStore.updateFindingVerification({
                findingId: finding.id,
                verificationStatus: "verification_failed",
                sandboxLogs: failureLogs,
                attempts: 0,
              });
              failedResults.push({
                findingId: finding.id,
                verificationStatus: "verification_failed",
                proposedDiff: finding.proposedDiff,
                sandboxLogs: failureLogs,
                attempts: 0,
                repairAttempts: 0,
                totalTokens: 0,
              });
            }
            return failedResults;
          }
          throw error;
        }

        const testCommand = input.testCommand?.trim() || prepared.detectedTestCommand;
        if (!testCommand) {
          const noTestLog =
            "Verification failed: no test command configured or detected in repository.";
          const failedResults: VerifySingleFindingResult[] = [];
          for (const finding of loaded.eligible) {
            await deps.reviewStore.updateFindingVerification({
              findingId: finding.id,
              verificationStatus: "verification_failed",
              sandboxLogs: noTestLog,
              attempts: 0,
            });
            failedResults.push({
              findingId: finding.id,
              verificationStatus: "verification_failed",
              proposedDiff: finding.proposedDiff,
              sandboxLogs: noTestLog,
              attempts: 0,
              repairAttempts: 0,
              totalTokens: 0,
            });
          }
          return failedResults;
        }

        const results: VerifySingleFindingResult[] = [];
        for (let idx = 0; idx < loaded.eligible.length; idx += 1) {
          const finding = loaded.eligible[idx]!;
          if (idx > 0) {
            // Reset working tree between findings so patches never leak across findings.
            await sandbox.commands
              .run("git reset --hard HEAD && git clean -fd", {
                cwd: prepared.workdir,
                timeoutMs: 15_000,
              })
              .catch(() => {});
          }

          const verified = await verifyFindingInSandbox(sandbox, {
            finding,
            repoFullName,
            branch,
            workdir: prepared.workdir,
            testCommand,
            llmProvider: credentials.llmProvider,
            llmModel: credentials.llmModel,
            llmApiKey: credentials.llmApiKey,
            knownSecrets,
            maxRepairAttempts: input.maxRepairAttempts,
            commandTimeoutMs: input.commandTimeoutMs,
            agentTimeoutMs: input.agentTimeoutMs,
            modelOverride: deps.modelOverride,
            runVerificationAgent: deps.runVerificationAgent,
            now: deps.now,
          });

          await deps.reviewStore.updateFindingVerification({
            findingId: finding.id,
            verificationStatus: verified.verificationStatus,
            proposedDiff: verified.proposedDiff,
            sandboxLogs: verified.sandboxLogs,
            attempts: verified.attempts,
          });

          results.push(verified);
        }

        return results;
      },
    );

    Object.assign(teardown, outer.teardown);

    return {
      sandboxId: outer.sandboxId,
      teardown,
      results: outer.result,
    };
  });

  const verifiedPassCount = execution.results.filter(
    (r) => r.verificationStatus === "verified_pass",
  ).length;
  const verificationFailedCount = execution.results.filter(
    (r) => r.verificationStatus === "verification_failed",
  ).length;
  const totalTokens = execution.results.reduce(
    (sum, r) => sum + r.totalTokens,
    0,
  );

  logVerificationEvent("info", "review.verification_completed", {
    reviewId: loaded.review.id,
    repoId: loaded.repo.id,
    sandboxId: execution.sandboxId,
    verifiedPassCount,
    verificationFailedCount,
    skippedCount: loaded.skipped.length,
    totalTokens,
  });

  return {
    reviewId: loaded.review.id,
    repoId: loaded.repo.id,
    sandboxId: execution.sandboxId,
    teardown: execution.teardown,
    results: execution.results,
    verifiedPassCount,
    verificationFailedCount,
    skippedCount: loaded.skipped.length,
    totalTokens,
  };
}
