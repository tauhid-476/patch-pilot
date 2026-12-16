import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildFileSearchQuery,
  buildReviewPrompt,
} from "@/lib/reviews/context";
import type { ParsedDiffFile } from "@/lib/reviews/diff-parser";
import type { ReviewFindingRecord } from "@/lib/reviews/repository";
import { formatSandboxOutput, redactSecrets } from "./redact";
import {
  buildInitialVerificationPrompt,
  buildRepairVerificationPrompt,
  formatVerificationLogs,
  type VerificationLoopState,
} from "./verify-loop";

describe("redactSecrets", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("redacts explicit known secrets, Neon connection strings, PEM keys, and provider tokens", () => {
    const pemKey = [
      "-----BEGIN RSA PRIVATE KEY-----",
      "MIIEpAIBAAKCAQEAtestPrivateKeyMaterial1234567890",
      "-----END RSA PRIVATE KEY-----",
    ].join("\n");

    const raw = [
      "Using key e2b_live_secret_1234567890",
      "Cloning https://x-access-token:ghs_0123456789abcdefABCDEF@github.com/octocat/repo.git",
      "Auth header Bearer eyJhbGciOiJIUzI1NiJ9.payload_signature_token",
      "Basic auth Basic dXNlcjpzZWNyZXRwYXNzd29yZA==",
      "OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      "ANTHROPIC=sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456",
      "GOOGLE=AIzaSyA1234567890abcdefghijk",
      "NEON_API=napi_0123456789abcdefABCDEF",
      "GATEWAY=vck_0123456789abcdefABCDEF",
      "INNGEST=signkey-prod-0123456789abcdefABCDEF",
      "DB=postgres://neondb_owner:superSecretPass123@ep-cool-rain.us-east-2.aws.neon.tech/neondb",
      "DB_POOLED=postgresql://neondb_owner:npg_PooledPass456@ep-cool-rain-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
      "x-goog-api-key: AIzaSyHeaderLeakedSecret12345",
      "PGPASSWORD=myInlineDbPassword",
      pemKey,
      "Custom=my-super-secret-value",
    ].join("\n");

    const clean = redactSecrets(raw, ["my-super-secret-value"]);

    expect(clean).not.toContain("e2b_live_secret_1234567890");
    expect(clean).not.toContain("ghs_0123456789abcdefABCDEF");
    expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(clean).not.toContain("dXNlcjpzZWNyZXRwYXNzd29yZA==");
    expect(clean).not.toContain("sk-proj-abcdefghijklmnopqrstuvwxyz123456");
    expect(clean).not.toContain("sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456");
    expect(clean).not.toContain("AIzaSyA1234567890abcdefghijk");
    expect(clean).not.toContain("napi_0123456789abcdefABCDEF");
    expect(clean).not.toContain("vck_0123456789abcdefABCDEF");
    expect(clean).not.toContain("signkey-prod-0123456789abcdefABCDEF");
    expect(clean).not.toContain("superSecretPass123");
    expect(clean).not.toContain("npg_PooledPass456");
    expect(clean).not.toContain("AIzaSyHeaderLeakedSecret12345");
    expect(clean).not.toContain("myInlineDbPassword");
    expect(clean).not.toContain("MIIEpAIBAAKCAQEAtestPrivateKeyMaterial1234567890");
    expect(clean).not.toContain("my-super-secret-value");

    expect(clean).toContain("https://[REDACTED]@github.com/octocat/repo.git");
    expect(clean).toContain(
      "postgres://[REDACTED]@ep-cool-rain.us-east-2.aws.neon.tech/neondb",
    );
    expect(clean).toContain(
      "postgresql://[REDACTED]@ep-cool-rain-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
    );
    expect(clean).toContain("Bearer [REDACTED]");
    expect(clean).toContain("Basic [REDACTED]");
  });

  it("automatically redacts configured runtime environment secrets including Neon URLs", () => {
    const pooledUrl =
      "postgresql://neondb_owner:npg_env_secret_111@ep-env-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require";
    const directUrl =
      "postgresql://neondb_owner:npg_env_secret_222@ep-env.us-east-2.aws.neon.tech/neondb?sslmode=require";
    vi.stubEnv("DATABASE_URL", pooledUrl);
    vi.stubEnv("DATABASE_URL_UNPOOLED", directUrl);
    vi.stubEnv("PLATFORM_E2B_API_KEY", "e2b_env_platform_secret_999");

    const clean = redactSecrets(
      `Env leak: ${pooledUrl} and ${directUrl} and e2b_env_platform_secret_999`,
    );

    expect(clean).not.toContain("npg_env_secret_111");
    expect(clean).not.toContain("npg_env_secret_222");
    expect(clean).not.toContain("e2b_env_platform_secret_999");
  });

  it("strips keys, tokens, and Neon connection strings from review and verification prompts and sandbox logs", () => {
    const githubToken = "ghs_secret_token_never_in_prompt_1234";
    const llmKey = "sk-proj-secretLlmKeyNeverInPrompt1234";
    const e2bKey = "e2b_secret_key_never_in_prompt_1234";
    const neonUrl =
      "postgresql://neondb_owner:npg_PromptSecret987@ep-branch-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require";

    vi.stubEnv("DATABASE_URL", neonUrl);

    const changedFiles: ParsedDiffFile[] = [
      {
        oldPath: "src/db.ts",
        newPath: "src/db.ts",
        path: "src/db.ts",
        status: "modified",
        additions: 2,
        deletions: 0,
        isBinary: false,
        hunks: [
          {
            header: "@@ -1,2 +1,4 @@ export function connect() {",
            oldStart: 1,
            oldLines: 2,
            newStart: 1,
            newLines: 4,
            addedLineRange: { start: 2, end: 3 },
            removedLineRange: null,
            content: `+const db = "${neonUrl}";\n+const tok = "${githubToken}";`,
            additions: 2,
            deletions: 0,
          },
        ],
      },
    ];

    const searchQuery = buildFileSearchQuery(changedFiles[0]!);
    expect(searchQuery).not.toContain("npg_PromptSecret987");
    expect(searchQuery).not.toContain(githubToken);

    const reviewPrompt = buildReviewPrompt({
      repoFullName: "octocat/demo",
      prNumber: 7,
      prTitle: `Fix db url ${neonUrl}`,
      baseBranch: "main",
      headBranch: "fix/db",
      changedFiles,
      fileContexts: [
        {
          filePath: "src/db.ts",
          query: searchQuery,
          emptyIndex: false,
          results: [
            {
              chunk: {
                id: "chunk-1",
                repoId: "repo-1",
                filePath: "src/env.ts",
                fileHash: "abc",
                symbolName: "config",
                startLine: 1,
                endLine: 3,
                language: "typescript",
                content: `export const KEY = "${llmKey}";`,
              },
              rrfScore: 0.5,
              vectorRank: 1,
              ftsRank: 1,
              cosineSimilarity: 0.9,
              ftsScore: 0.8,
            },
          ],
        },
      ],
      knownSecrets: [githubToken, llmKey, e2bKey],
    });

    expect(reviewPrompt).not.toContain("npg_PromptSecret987");
    expect(reviewPrompt).not.toContain(githubToken);
    expect(reviewPrompt).not.toContain(llmKey);
    expect(reviewPrompt).toContain("[REDACTED]");

    const finding: ReviewFindingRecord = {
      id: "finding-1",
      reviewId: "review-1",
      filePath: "src/db.ts",
      startLine: 1,
      endLine: 3,
      severity: "critical",
      category: "security",
      title: `Leaked ${llmKey}`,
      explanation: `Uses ${neonUrl} and ${e2bKey}`,
      proposedDiff: `-const url = "${neonUrl}";\n+const url = process.env.DATABASE_URL;`,
      verificationStatus: "pending",
      sandboxLogs: null,
      attempts: 0,
    };

    const initialPrompt = buildInitialVerificationPrompt({
      repoFullName: "octocat/demo",
      branch: "fix/db",
      testCommand: "pnpm test",
      finding,
      knownSecrets: [githubToken, llmKey, e2bKey],
    });
    expect(initialPrompt).not.toContain(llmKey);
    expect(initialPrompt).not.toContain(e2bKey);
    expect(initialPrompt).not.toContain("npg_PromptSecret987");

    const repairPrompt = buildRepairVerificationPrompt({
      repoFullName: "octocat/demo",
      branch: "fix/db",
      testCommand: "pnpm test",
      finding,
      lastTestRun: {
        attempt: 1,
        status: "failed",
        exitCode: 1,
        command: "pnpm test",
        stdout: "",
        stderr: "",
        logs: `Error connecting ${neonUrl} with ${githubToken}`,
        durationMs: 120,
      },
      lastPatchError: `Patch failed near ${e2bKey}`,
      currentDiff: `+const k = "${llmKey}";`,
      remainingRepairs: 2,
      knownSecrets: [githubToken, llmKey, e2bKey],
    });
    expect(repairPrompt).not.toContain(githubToken);
    expect(repairPrompt).not.toContain(llmKey);
    expect(repairPrompt).not.toContain(e2bKey);
    expect(repairPrompt).not.toContain("npg_PromptSecret987");

    const loopState: VerificationLoopState = {
      patchedFiles: new Map(),
      hasAppliedPatch: false,
      hasPassedTestsSinceLastPatch: false,
      patchTestRuns: 1,
      repairAttempts: 0,
      testRuns: [
        {
          attempt: 1,
          status: "failed",
          exitCode: 1,
          command: "pnpm test",
          stdout: `Connecting to ${neonUrl}`,
          stderr: `Token=${githubToken} E2B=${e2bKey}`,
          logs: "",
          durationMs: 42,
        },
      ],
      lastPatchError: `Failed with ${llmKey}`,
      notes: [`Note mentioning ${neonUrl}`],
    };

    const savedLogs = formatVerificationLogs(loopState, [
      githubToken,
      llmKey,
      e2bKey,
    ]);
    expect(savedLogs).not.toContain("npg_PromptSecret987");
    expect(savedLogs).not.toContain(githubToken);
    expect(savedLogs).not.toContain(llmKey);
    expect(savedLogs).not.toContain(e2bKey);
    expect(savedLogs).toContain("[REDACTED]");
  });

  it("formats combined stdout/stderr and truncates oversized logs", () => {
    const longOut = "A".repeat(500);
    const formatted = formatSandboxOutput(longOut, "boom ghs_secret1234567890", {
      maxChars: 220,
    });

    expect(formatted).toContain("...[truncated ");
    expect(formatted).toContain("[stderr]");
    expect(formatted).not.toContain("ghs_secret1234567890");
  });
});
