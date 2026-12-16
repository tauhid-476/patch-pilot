import { describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/lib/credentials/crypto";
import type {
  CredentialRecord,
  CredentialRepository,
} from "@/lib/credentials/repository";
import type { RepoStore } from "@/lib/repos/repository";
import type { SandboxClient, SandboxInstance } from "./client";
import {
  MissingE2bKeyError,
  runSandboxBaseline,
  SandboxValidationError,
  withE2bSandbox,
} from "./harness";

const TEST_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");

function makeCredRepo(
  userId: string,
  e2bKey: string | null,
): CredentialRepository {
  const records = new Map<string, CredentialRecord>();
  if (e2bKey) {
    records.set(`${userId}:e2b`, {
      provider: "e2b",
      encryptedValue: encryptSecret(e2bKey, TEST_MASTER_KEY, `${userId}:e2b`),
      fingerprint: "fp",
      hint: e2bKey.slice(-4),
      status: "valid",
      lastValidatedAt: new Date(),
      updatedAt: new Date(),
    });
  }

  return {
    async list() {
      return [...records.values()];
    },
    async find(uid, provider) {
      return records.get(`${uid}:${provider}`) ?? null;
    },
    async upsert() {
      throw new Error("not implemented");
    },
    async setStatus() {
      return null;
    },
    async remove() {
      return false;
    },
  };
}

function makeRepoStore(
  repo: {
    id: string;
    userId: string;
    owner: string;
    name: string;
    defaultBranch: string;
    installationId: number | null;
  } | null,
): Pick<RepoStore, "findRepositoryById"> {
  return {
    async findRepositoryById(userId, repoId) {
      if (!repo || repo.userId !== userId || repo.id !== repoId) {
        return null;
      }
      return {
        ...repo,
        githubRepoId: 4201,
        lastIndexedCommit: null,
        embeddingProvider: null,
        embeddingModel: null,
        status: "indexed",
        chunkCount: 3,
        createdAt: new Date(),
      };
    },
  };
}

describe("E2B sandbox harness", () => {
  it("fails clearly when the user has no BYOK E2B key stored", async () => {
    const prevMaster = process.env.CREDENTIALS_ENCRYPTION_KEY;
    process.env.CREDENTIALS_ENCRYPTION_KEY = TEST_MASTER_KEY;
    try {
      const createSpy = vi.fn();
      const sandboxClient: SandboxClient = { create: createSpy };

      await expect(
        runSandboxBaseline(
          {
            credRepo: makeCredRepo("user-1", null),
            sandboxClient,
          },
          {
            userId: "user-1",
            owner: "octocat",
            name: "demo",
            branch: "main",
          },
        ),
      ).rejects.toBeInstanceOf(MissingE2bKeyError);

      expect(createSpy).not.toHaveBeenCalled();
    } finally {
      process.env.CREDENTIALS_ENCRYPTION_KEY = prevMaster;
    }
  });

  it("creates sandbox with user E2B key, shallow-clones, installs deps, runs baseline tests, and kills sandbox in finally", async () => {
    const prevMaster = process.env.CREDENTIALS_ENCRYPTION_KEY;
    process.env.CREDENTIALS_ENCRYPTION_KEY = TEST_MASTER_KEY;
    try {
      const commandsRun: Array<{
        cmd: string;
        cwd?: string;
        envs?: Record<string, string>;
      }> = [];
      const killMock = vi.fn(async () => true);
      const createMock = vi.fn(async () => {
        const instance: SandboxInstance = {
          sandboxId: "sbx_test_001",
          commands: {
            async run(cmd, opts) {
              commandsRun.push({ cmd, cwd: opts?.cwd, envs: opts?.envs });
              if (cmd.includes("clone --depth 1")) {
                return {
                  exitCode: 0,
                  stdout: "",
                  stderr: "Cloning into '/home/user/repo'...",
                };
              }
              if (cmd.includes("TEST_SCRIPT:")) {
                return {
                  exitCode: 0,
                  stdout: [
                    "FILE:package.json",
                    "FILE:pnpm-lock.yaml",
                    "TEST_SCRIPT:vitest run",
                    "BIN:pnpm",
                    "BIN:npm",
                  ].join("\n"),
                  stderr: "",
                };
              }
              if (cmd === "pnpm install --frozen-lockfile") {
                return {
                  exitCode: 0,
                  stdout: "Packages: +42\nDone in 1.2s",
                  stderr: "",
                };
              }
              if (cmd === "pnpm test") {
                return {
                  exitCode: 0,
                  stdout: "Test Files 2 passed (2)\nTests 5 passed (5)",
                  stderr: "",
                };
              }
              return { exitCode: 0, stdout: "", stderr: "" };
            },
          },
          files: {
            async read() {
              return "";
            },
            async write() {},
          },
          kill: killMock,
        };
        return instance;
      });

      const repoId = "11111111-1111-4111-8111-111111111111";
      const result = await runSandboxBaseline(
        {
          credRepo: makeCredRepo("user-1", "e2b_user_secret_key_9999"),
          repoStore: makeRepoStore({
            id: repoId,
            userId: "user-1",
            owner: "octocat",
            name: "patch-pilot-demo",
            defaultBranch: "main",
            installationId: 5001,
          }),
          githubClient: {
            async createInstallationToken() {
              return "ghs_install_secret_token_abc";
            },
          },
          sandboxClient: { create: createMock },
        },
        {
          userId: "user-1",
          repoId,
          branch: "feature/fix-bug",
        },
      );

      expect(createMock).toHaveBeenCalledWith(
        expect.objectContaining({
          apiKey: "e2b_user_secret_key_9999",
        }),
      );
      expect(commandsRun[0]?.cmd).toContain("clone --depth 1 --branch 'feature/fix-bug'");
      expect(commandsRun[0]?.envs?.GITHUB_TOKEN).toBe("ghs_install_secret_token_abc");
      expect(commandsRun[2]?.cmd).toBe("pnpm install --frozen-lockfile");
      expect(commandsRun[3]?.cmd).toBe("pnpm test");

      expect(result.sandboxId).toBe("sbx_test_001");
      expect(result.credentialSource).toBe("user");
      expect(result.status).toBe("passed");
      expect(result.stage).toBe("completed");
      expect(result.clone?.ok).toBe(true);
      expect(result.install).toMatchObject({
        status: "passed",
        command: "pnpm install --frozen-lockfile",
        exitCode: 0,
      });
      expect(result.baseline).toMatchObject({
        status: "passed",
        command: "pnpm test",
        exitCode: 0,
      });
      expect(result.baseline?.logs).toContain("Tests 5 passed (5)");
      expect(result.teardown).toMatchObject({
        attempted: true,
        killed: true,
        error: null,
      });
      expect(killMock).toHaveBeenCalledTimes(1);
    } finally {
      process.env.CREDENTIALS_ENCRYPTION_KEY = prevMaster;
    }
  });

  it("captures failing baseline test output and redacts secrets while still tearing down", async () => {
    const prevMaster = process.env.CREDENTIALS_ENCRYPTION_KEY;
    process.env.CREDENTIALS_ENCRYPTION_KEY = TEST_MASTER_KEY;
    try {
      const killMock = vi.fn(async () => true);
      const sandboxClient: SandboxClient = {
        async create() {
          return {
            sandboxId: "sbx_test_fail",
            commands: {
              async run(cmd) {
                if (cmd.includes("clone --depth 1")) {
                  return { exitCode: 0, stdout: "cloned", stderr: "" };
                }
                if (cmd === "npm install") {
                  return { exitCode: 0, stdout: "added 10 packages", stderr: "" };
                }
                if (cmd === "npm test") {
                  return {
                    exitCode: 1,
                    stdout: "FAIL src/math.test.ts",
                    stderr:
                      "Error: token ghs_leak_token_1234567890 and e2b_user_secret_key_8888",
                  };
                }
                return { exitCode: 0, stdout: "", stderr: "" };
              },
            },
            files: {
              async read() {
                return "";
              },
              async write() {},
            },
            kill: killMock,
          };
        },
      };

      const result = await runSandboxBaseline(
        {
          credRepo: makeCredRepo("user-1", "e2b_user_secret_key_8888"),
          sandboxClient,
        },
        {
          userId: "user-1",
          owner: "octocat",
          name: "buggy-repo",
          branch: "main",
          installCommand: "npm install",
          testCommand: "npm test",
        },
      );

      expect(result.status).toBe("failed");
      expect(result.baseline?.exitCode).toBe(1);
      expect(result.baseline?.logs).toContain("FAIL src/math.test.ts");
      expect(result.baseline?.logs).not.toContain("ghs_leak_token_1234567890");
      expect(result.baseline?.logs).not.toContain("e2b_user_secret_key_8888");
      expect(result.teardown).toMatchObject({ attempted: true, killed: true });
      expect(killMock).toHaveBeenCalledTimes(1);
    } finally {
      process.env.CREDENTIALS_ENCRYPTION_KEY = prevMaster;
    }
  });

  it("kills the sandbox in a finally block even when an error is thrown mid-run", async () => {
    const prevMaster = process.env.CREDENTIALS_ENCRYPTION_KEY;
    process.env.CREDENTIALS_ENCRYPTION_KEY = TEST_MASTER_KEY;
    try {
      const killMock = vi.fn(async () => true);
      const sandboxClient: SandboxClient = {
        async create() {
          return {
            sandboxId: "sbx_err_001",
            commands: {
              async run() {
                throw new Error("unexpected network failure");
              },
            },
            files: {
              async read() {
                return "";
              },
              async write() {},
            },
            kill: killMock,
          };
        },
      };

      await expect(
        withE2bSandbox(
          {
            credRepo: makeCredRepo("user-1", "e2b_user_secret_key_7777"),
            sandboxClient,
          },
          { userId: "user-1" },
          async (sandbox) => {
            await sandbox.commands.run("npm test");
          },
        ),
      ).rejects.toThrow("unexpected network failure");

      expect(killMock).toHaveBeenCalledTimes(1);

      const cloneFailClient: SandboxClient = {
        async create() {
          return {
            sandboxId: "sbx_clone_fail",
            commands: {
              async run() {
                return {
                  exitCode: 128,
                  stdout: "",
                  stderr: "fatal: Remote branch missing not found in upstream origin",
                };
              },
            },
            files: {
              async read() {
                return "";
              },
              async write() {},
            },
            kill: killMock,
          };
        },
      };

      const cloneFailResult = await runSandboxBaseline(
        {
          credRepo: makeCredRepo("user-1", "e2b_user_secret_key_7777"),
          sandboxClient: cloneFailClient,
        },
        {
          userId: "user-1",
          owner: "octocat",
          name: "demo",
          branch: "missing",
        },
      );

      expect(cloneFailResult.status).toBe("error");
      expect(cloneFailResult.stage).toBe("clone");
      expect(cloneFailResult.teardown).toMatchObject({
        attempted: true,
        killed: true,
      });
      expect(killMock).toHaveBeenCalledTimes(2);
    } finally {
      process.env.CREDENTIALS_ENCRYPTION_KEY = prevMaster;
    }
  });

  it("rejects invalid branch names before creating a sandbox", async () => {
    const prevMaster = process.env.CREDENTIALS_ENCRYPTION_KEY;
    process.env.CREDENTIALS_ENCRYPTION_KEY = TEST_MASTER_KEY;
    try {
      const createSpy = vi.fn();
      await expect(
        runSandboxBaseline(
          {
            credRepo: makeCredRepo("user-1", "e2b_user_secret_key_7777"),
            sandboxClient: { create: createSpy },
          },
          {
            userId: "user-1",
            owner: "octocat",
            name: "demo",
            branch: "main; rm -rf /",
          },
        ),
      ).rejects.toBeInstanceOf(SandboxValidationError);
      expect(createSpy).not.toHaveBeenCalled();
    } finally {
      process.env.CREDENTIALS_ENCRYPTION_KEY = prevMaster;
    }
  });
});
