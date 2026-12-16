import path from "node:path";
import { providerDefinition } from "@/lib/credentials/providers";
import type { CredentialRepository } from "@/lib/credentials/repository";
import { resolveProviderCredential } from "@/lib/credentials/service";
import { getDemoRepoConfig, getDemoSeedFiles } from "@/lib/demo/seed-repo";
import type { GitHubAppClient } from "@/lib/github/client";
import { logEvent, type LogLevel } from "@/lib/logging";
import type { RepoStore } from "@/lib/repos/repository";
import { isValidUuid, RepositoryNotFoundError } from "@/lib/repos/service";
import {
  createE2bSandboxClient,
  DEFAULT_COMMAND_TIMEOUT_MS,
  DEFAULT_SANDBOX_TIMEOUT_MS,
  type SandboxClient,
  type SandboxInstance,
} from "./client";
import { resolveSandboxPath } from "./patch";
import { formatSandboxOutput, redactSecrets } from "./redact";

export const SANDBOX_REPO_DIR = "/home/user/repo";

const GITHUB_SLUG_RE = /^[A-Za-z0-9._-]+$/;
const SAFE_BRANCH_RE = /^[A-Za-z0-9._/@+-]+$/;
const MAX_COMMAND_LENGTH = 512;

export class MissingE2bKeyError extends Error {
  constructor() {
    const label = providerDefinition("e2b").label;
    super(
      `Missing ${label} API key. Add your ${label} key in Settings to run sandbox verification.`,
    );
    this.name = "MissingE2bKeyError";
  }
}

export class SandboxValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxValidationError";
  }
}

export type SandboxStage = "create" | "clone" | "install" | "test" | "completed";

export class SandboxStageError extends Error {
  readonly stage: Exclude<SandboxStage, "completed">;
  readonly exitCode: number | null;
  readonly command: string | null;
  readonly durationMs: number;
  readonly logs: string;

  constructor(
    stage: Exclude<SandboxStage, "completed">,
    message: string,
    options: {
      exitCode?: number | null;
      command?: string | null;
      durationMs?: number;
      logs?: string;
    } = {},
  ) {
    super(message);
    this.name = "SandboxStageError";
    this.stage = stage;
    this.exitCode = options.exitCode ?? null;
    this.command = options.command ?? null;
    this.durationMs = options.durationMs ?? 0;
    this.logs = options.logs ?? "";
  }
}

export type SandboxTeardownResult = {
  attempted: boolean;
  killed: boolean;
  durationMs: number;
  error: string | null;
};

export type SandboxCloneResult = {
  ok: boolean;
  durationMs: number;
  logs: string;
};

export type SandboxInstallResult = {
  status: "passed" | "failed" | "skipped";
  command: string | null;
  exitCode: number | null;
  durationMs: number;
  logs: string;
};

export type SandboxTestRunResult = {
  status: "passed" | "failed" | "skipped";
  command: string | null;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  logs: string;
  durationMs: number;
};

export type SandboxBaselineResult = {
  sandboxId: string | null;
  credentialSource: "user" | "platform";
  repoFullName: string;
  branch: string;
  status: "passed" | "failed" | "skipped" | "error";
  stage: SandboxStage;
  clone: SandboxCloneResult | null;
  install: SandboxInstallResult | null;
  baseline: SandboxTestRunResult | null;
  teardown: SandboxTeardownResult;
  totalDurationMs: number;
  errorMessage: string | null;
};

export type SandboxHarnessDeps = {
  credRepo: CredentialRepository;
  repoStore?: Pick<RepoStore, "findRepositoryById">;
  githubClient?: Pick<GitHubAppClient, "createInstallationToken">;
  sandboxClient?: SandboxClient;
  now?: () => number;
};

export type WithSandboxOptions = {
  userId: string;
  allowPlatformFallback?: boolean;
  apiKey?: string;
  timeoutMs?: number;
  template?: string;
  metadata?: Record<string, string>;
  onTeardown?: (teardown: SandboxTeardownResult) => void;
};

export type PrepareSandboxRepoInput = {
  owner: string;
  name: string;
  branch: string;
  workdir?: string;
  githubToken?: string | null;
  seedFiles?: readonly { path: string; content: string }[];
  installCommand?: string | null;
  testCommand?: string | null;
  knownSecrets?: readonly (string | null | undefined)[];
  commandTimeoutMs?: number;
  now?: () => number;
};

export type PreparedSandboxRepo = {
  workdir: string;
  detectedTestCommand: string | null;
  clone: SandboxCloneResult;
  install: SandboxInstallResult;
};

export type RunBaselineInput = {
  userId: string;
  repoId?: string;
  owner?: string;
  name?: string;
  branch?: string | null;
  installationId?: number | null;
  installCommand?: string | null;
  testCommand?: string | null;
  allowPlatformFallback?: boolean;
  sandboxTimeoutMs?: number;
  commandTimeoutMs?: number;
  throwOnStageError?: boolean;
};

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function validateRepoCoordinates(owner: string, name: string): void {
  if (!GITHUB_SLUG_RE.test(owner) || !GITHUB_SLUG_RE.test(name)) {
    throw new SandboxValidationError("Repository owner and name are invalid.");
  }
}

export function validateBranchName(branch: string): string {
  const trimmed = branch.trim();
  if (
    !trimmed ||
    trimmed.length > 200 ||
    trimmed.startsWith("-") ||
    trimmed.includes("..") ||
    trimmed.includes("\\") ||
    !SAFE_BRANCH_RE.test(trimmed)
  ) {
    throw new SandboxValidationError("Invalid git branch name.");
  }
  return trimmed;
}

export function normalizeOptionalCommand(
  raw: string | null | undefined,
  label: string,
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length > MAX_COMMAND_LENGTH || /[\r\n\0]/.test(trimmed)) {
    throw new SandboxValidationError(
      `${label} must be a single line under ${MAX_COMMAND_LENGTH} characters.`,
    );
  }
  return trimmed;
}

function logSandboxEvent(
  level: LogLevel,
  event: string,
  details: Record<string, string | number | boolean | null | undefined>,
  knownSecrets: readonly (string | null | undefined)[] = [],
): void {
  logEvent(level, event, details, knownSecrets);
}

type DetectedEnvironment = {
  installCommand: string | null;
  testCommand: string | null;
};

const DETECT_PROJECT_CMD = [
  "for f in package.json pnpm-lock.yaml yarn.lock package-lock.json requirements.txt pyproject.toml pytest.ini setup.cfg; do",
  '  [ -f "$f" ] && echo "FILE:$f";',
  "done;",
  'if [ -f package.json ] && command -v node >/dev/null 2>&1; then',
  '  node -e \'try{const p=JSON.parse(require("fs").readFileSync("package.json","utf8"));if(p.scripts&&typeof p.scripts.test==="string")console.log("TEST_SCRIPT:"+p.scripts.test)}catch{}\';',
  "fi;",
  'command -v pnpm >/dev/null 2>&1 && echo "BIN:pnpm";',
  'command -v yarn >/dev/null 2>&1 && echo "BIN:yarn";',
  'command -v npm >/dev/null 2>&1 && echo "BIN:npm";',
  'command -v pytest >/dev/null 2>&1 && echo "BIN:pytest";',
  'command -v python3 >/dev/null 2>&1 && echo "BIN:python3";',
  "true",
].join(" ");

export function parseDetectedCommands(stdout: string): DetectedEnvironment {
  const files = new Set<string>();
  const bins = new Set<string>();
  let testScript: string | null = null;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("FILE:")) {
      files.add(line.slice("FILE:".length));
    } else if (line.startsWith("BIN:")) {
      bins.add(line.slice("BIN:".length));
    } else if (line.startsWith("TEST_SCRIPT:")) {
      testScript = line.slice("TEST_SCRIPT:".length).trim();
    }
  }

  let installCommand: string | null = null;
  if (files.has("pnpm-lock.yaml")) {
    installCommand = bins.has("pnpm")
      ? "pnpm install --frozen-lockfile"
      : "npx --yes pnpm install --frozen-lockfile";
  } else if (files.has("yarn.lock")) {
    installCommand = bins.has("yarn")
      ? "yarn install --frozen-lockfile"
      : "npx --yes yarn install --frozen-lockfile";
  } else if (files.has("package-lock.json")) {
    installCommand = "npm ci";
  } else if (files.has("package.json")) {
    installCommand = "npm install";
  } else if (files.has("requirements.txt")) {
    installCommand = bins.has("python3")
      ? "python3 -m pip install -r requirements.txt"
      : "pip install -r requirements.txt";
  } else if (files.has("pyproject.toml")) {
    installCommand = bins.has("python3")
      ? "python3 -m pip install -e ."
      : "pip install -e .";
  }

  const hasUsefulNpmTest =
    Boolean(testScript) &&
    !testScript!.includes("no test specified");

  let testCommand: string | null = null;
  if (files.has("package.json") && hasUsefulNpmTest) {
    if (files.has("pnpm-lock.yaml")) {
      testCommand = bins.has("pnpm") ? "pnpm test" : "npx --yes pnpm test";
    } else if (files.has("yarn.lock")) {
      testCommand = bins.has("yarn") ? "yarn test" : "npx --yes yarn test";
    } else {
      testCommand = "npm test";
    }
  } else if (
    files.has("pytest.ini") ||
    files.has("pyproject.toml") ||
    files.has("requirements.txt") ||
    files.has("setup.cfg")
  ) {
    if (bins.has("pytest")) {
      testCommand = "pytest";
    } else if (bins.has("python3")) {
      testCommand = "python3 -m pytest";
    }
  }

  return { installCommand, testCommand };
}

/**
 * Resolves the user's BYOK E2B key (or platform key only when explicitly opted
 * in for Demo Mode), creates a sandbox, runs `fn`, and ALWAYS kills the sandbox
 * in a `finally` block even when `fn` throws.
 */
export async function withE2bSandbox<T>(
  deps: Pick<SandboxHarnessDeps, "credRepo" | "sandboxClient" | "now">,
  options: WithSandboxOptions,
  fn: (
    sandbox: SandboxInstance,
    context: { apiKey: string; credentialSource: "user" | "platform" },
  ) => Promise<T>,
): Promise<{
  result: T;
  sandboxId: string;
  credentialSource: "user" | "platform";
  teardown: SandboxTeardownResult;
}> {
  const now = deps.now ?? Date.now;
  let apiKey = options.apiKey?.trim() || null;
  let credentialSource: "user" | "platform" = "user";

  if (!apiKey) {
    const resolved = await resolveProviderCredential(
      deps.credRepo,
      options.userId,
      "e2b",
      { allowPlatformFallback: options.allowPlatformFallback },
    );
    if (!resolved.apiKey || resolved.source === "none") {
      throw new MissingE2bKeyError();
    }
    apiKey = resolved.apiKey;
    credentialSource = resolved.source;
  }

  const sandboxClient = deps.sandboxClient ?? createE2bSandboxClient();
  const sandbox = await sandboxClient.create({
    apiKey,
    timeoutMs: options.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS,
    template: options.template,
    metadata: options.metadata,
  });

  logSandboxEvent("info", "sandbox.created", {
    sandboxId: sandbox.sandboxId,
    credentialSource,
  });

  const teardown: SandboxTeardownResult = {
    attempted: false,
    killed: false,
    durationMs: 0,
    error: null,
  };

  try {
    const result = await fn(sandbox, { apiKey, credentialSource });
    return {
      result,
      sandboxId: sandbox.sandboxId,
      credentialSource,
      teardown,
    };
  } finally {
    const killStart = now();
    teardown.attempted = true;
    try {
      const killed = await sandbox.kill();
      teardown.killed = Boolean(killed);
      teardown.durationMs = Math.max(0, now() - killStart);
      logSandboxEvent("info", "sandbox.killed", {
        sandboxId: sandbox.sandboxId,
        killed: teardown.killed,
        durationMs: teardown.durationMs,
      });
    } catch (killError) {
      teardown.killed = false;
      teardown.durationMs = Math.max(0, now() - killStart);
      teardown.error = redactSecrets(
        killError instanceof Error ? killError.message : "Sandbox kill failed.",
        [apiKey],
      );
      logSandboxEvent(
        "warn",
        "sandbox.kill_failed",
        {
          sandboxId: sandbox.sandboxId,
          durationMs: teardown.durationMs,
        },
        [apiKey],
      );
    } finally {
      options.onTeardown?.(teardown);
    }
  }
}

/**
 * Shallow-clones the target branch via `sandbox.commands.run()` (never the
 * deprecated `sandbox.git` module) and installs dependencies.
 */
export async function prepareSandboxRepository(
  sandbox: SandboxInstance,
  input: PrepareSandboxRepoInput,
): Promise<PreparedSandboxRepo> {
  const now = input.now ?? Date.now;
  const workdir = input.workdir ?? SANDBOX_REPO_DIR;
  const timeoutMs = input.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  validateRepoCoordinates(input.owner, input.name);
  const branch = validateBranchName(input.branch);

  const knownSecrets = [
    ...(input.knownSecrets ?? []),
    input.githubToken,
  ];
  const cloneStart = now();
  let cloneLogs = "";

  if (input.seedFiles && input.seedFiles.length > 0) {
    const parentDirs = new Set<string>([workdir]);
    for (const file of input.seedFiles) {
      const absPath = resolveSandboxPath(workdir, file.path);
      parentDirs.add(path.posix.dirname(absPath));
    }

    const mkdirCmd = `rm -rf ${shellQuote(workdir)} && mkdir -p ${[...parentDirs].map(shellQuote).join(" ")}`;
    const mkdirRes = await sandbox.commands.run(mkdirCmd, { timeoutMs });
    if (mkdirRes.exitCode !== 0) {
      throw new SandboxStageError(
        "clone",
        `Failed to prepare seeded workspace for ${input.owner}/${input.name} [exit ${mkdirRes.exitCode}].`,
        {
          exitCode: mkdirRes.exitCode,
          durationMs: Math.max(0, now() - cloneStart),
          logs: formatSandboxOutput(mkdirRes.stdout, mkdirRes.stderr, {
            knownSecrets,
          }),
        },
      );
    }

    for (const file of input.seedFiles) {
      const absPath = resolveSandboxPath(workdir, file.path);
      await sandbox.files.write(absPath, file.content);
    }

    const gitInitCmd = [
      "git init",
      `git checkout -B ${shellQuote(branch)}`,
      "git config user.name 'PatchPilot Demo'",
      "git config user.email 'demo@patchpilot.dev'",
      "git add -A",
      "git commit -m 'Seed demo repository'",
    ].join(" && ");

    const gitRes = await sandbox.commands.run(gitInitCmd, {
      cwd: workdir,
      timeoutMs,
    });
    if (gitRes.exitCode !== 0) {
      throw new SandboxStageError(
        "clone",
        `Failed to initialize seeded git repository for ${input.owner}/${input.name} (${branch}) [exit ${gitRes.exitCode}].`,
        {
          exitCode: gitRes.exitCode,
          durationMs: Math.max(0, now() - cloneStart),
          logs: formatSandboxOutput(gitRes.stdout, gitRes.stderr, {
            knownSecrets,
          }),
        },
      );
    }

    cloneLogs = `Materialized ${input.seedFiles.length} seeded demo files on branch ${branch}.`;
  } else {
    const cloneUrl = `https://github.com/${input.owner}/${input.name}.git`;
    const cloneCmd = input.githubToken
      ? `rm -rf ${shellQuote(workdir)} && git -c credential.helper='!f() { echo "username=x-access-token"; echo "password=$GITHUB_TOKEN"; }; f' clone --depth 1 --branch ${shellQuote(branch)} --single-branch ${shellQuote(cloneUrl)} ${shellQuote(workdir)}`
      : `rm -rf ${shellQuote(workdir)} && git clone --depth 1 --branch ${shellQuote(branch)} --single-branch ${shellQuote(cloneUrl)} ${shellQuote(workdir)}`;

    const cloneRes = await sandbox.commands.run(cloneCmd, {
      timeoutMs,
      envs: {
        GIT_TERMINAL_PROMPT: "0",
        ...(input.githubToken ? { GITHUB_TOKEN: input.githubToken } : {}),
      },
    });
    cloneLogs = formatSandboxOutput(cloneRes.stdout, cloneRes.stderr, {
      knownSecrets,
    });

    if (cloneRes.exitCode !== 0) {
      throw new SandboxStageError(
        "clone",
        `Failed to shallow-clone ${input.owner}/${input.name} (${branch}) [exit ${cloneRes.exitCode}].`,
        {
          exitCode: cloneRes.exitCode,
          durationMs: Math.max(0, now() - cloneStart),
          logs: cloneLogs,
        },
      );
    }
  }

  const cloneDurationMs = Math.max(0, now() - cloneStart);

  const clone: SandboxCloneResult = {
    ok: true,
    durationMs: cloneDurationMs,
    logs: cloneLogs,
  };

  let resolvedInstall = normalizeOptionalCommand(
    input.installCommand,
    "Install command",
  );
  let resolvedTest = normalizeOptionalCommand(
    input.testCommand,
    "Test command",
  );

  if (resolvedInstall === null || resolvedTest === null) {
    const detectRes = await sandbox.commands.run(DETECT_PROJECT_CMD, {
      cwd: workdir,
      timeoutMs: 30_000,
    });
    const detected = parseDetectedCommands(detectRes.stdout);
    if (resolvedInstall === null) {
      resolvedInstall = detected.installCommand;
    }
    if (resolvedTest === null) {
      resolvedTest = detected.testCommand;
    }
  }

  if (!resolvedInstall) {
    return {
      workdir,
      detectedTestCommand: resolvedTest,
      clone,
      install: {
        status: "skipped",
        command: null,
        exitCode: null,
        durationMs: 0,
        logs: "No dependency manifest detected; skipped dependency install.",
      },
    };
  }

  const installStart = now();
  const installRes = await sandbox.commands.run(resolvedInstall, {
    cwd: workdir,
    timeoutMs,
  });
  const installDurationMs = Math.max(0, now() - installStart);
  const installLogs = formatSandboxOutput(
    installRes.stdout,
    installRes.stderr,
    { knownSecrets },
  );

  if (installRes.exitCode !== 0) {
    throw new SandboxStageError(
      "install",
      `Dependency install failed (${resolvedInstall}) [exit ${installRes.exitCode}].`,
      {
        exitCode: installRes.exitCode,
        command: resolvedInstall,
        durationMs: installDurationMs,
        logs: installLogs,
      },
    );
  }

  return {
    workdir,
    detectedTestCommand: resolvedTest,
    clone,
    install: {
      status: "passed",
      command: resolvedInstall,
      exitCode: installRes.exitCode,
      durationMs: installDurationMs,
      logs: installLogs,
    },
  };
}

/**
 * Runs a command inside the sandbox workspace and returns redacted stdout,
 * stderr, combined logs, exit code, and timing.
 */
export async function runSandboxTestCommand(
  sandbox: SandboxInstance,
  options: {
    workdir: string;
    command: string | null;
    timeoutMs?: number;
    knownSecrets?: readonly (string | null | undefined)[];
    now?: () => number;
  },
): Promise<SandboxTestRunResult> {
  const now = options.now ?? Date.now;
  if (!options.command) {
    return {
      status: "skipped",
      command: null,
      exitCode: null,
      stdout: "",
      stderr: "",
      logs: "No test command configured or detected (add a package.json test script, pytest suite, or specify a custom test command).",
      durationMs: 0,
    };
  }

  const start = now();
  const res = await sandbox.commands.run(options.command, {
    cwd: options.workdir,
    envs: { NO_COLOR: "1", FORCE_COLOR: "0" },
    timeoutMs: options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
  });
  const durationMs = Math.max(0, now() - start);
  const stdout = redactSecrets(res.stdout, options.knownSecrets);
  const stderr = redactSecrets(res.stderr, options.knownSecrets);
  const logs = formatSandboxOutput(res.stdout, res.stderr, {
    knownSecrets: options.knownSecrets,
  });

  return {
    status: res.exitCode === 0 ? "passed" : "failed",
    command: options.command,
    exitCode: res.exitCode,
    stdout,
    stderr,
    logs,
    durationMs,
  };
}

/**
 * End-to-end baseline harness: resolves the user's E2B key (and GitHub
 * installation token if connected), spins up an E2B sandbox, shallow-clones the
 * branch, installs dependencies, runs the baseline test command, captures
 * status + redacted logs, and ALWAYS kills the sandbox in a `finally` block.
 */
export async function runSandboxBaseline(
  deps: SandboxHarnessDeps,
  input: RunBaselineInput,
): Promise<SandboxBaselineResult> {
  const now = deps.now ?? Date.now;
  const totalStart = now();

  let owner = input.owner?.trim() ?? "";
  let name = input.name?.trim() ?? "";
  let branch = input.branch?.trim() ?? "";
  let installationId = input.installationId ?? null;
  let useDemoSeedFiles = false;

  if (input.repoId) {
    if (!isValidUuid(input.repoId)) {
      throw new SandboxValidationError("Invalid repository id.");
    }
    if (!deps.repoStore) {
      throw new Error("repoStore is required when repoId is specified.");
    }
    const repo = await deps.repoStore.findRepositoryById(
      input.userId,
      input.repoId,
    );
    if (!repo) {
      throw new RepositoryNotFoundError("Repository not found.");
    }
    owner = repo.owner;
    name = repo.name;
    branch = branch || repo.defaultBranch;
    installationId = installationId ?? repo.installationId;
    useDemoSeedFiles =
      Boolean(repo.isDemo) && !getDemoRepoConfig().useRemoteGithubClone;
  }

  validateRepoCoordinates(owner, name);
  const validatedBranch = validateBranchName(branch || "main");
  const explicitInstall = normalizeOptionalCommand(
    input.installCommand,
    "Install command",
  );
  const explicitTest = normalizeOptionalCommand(
    input.testCommand,
    "Test command",
  );

  let githubToken: string | null = null;
  if (installationId && deps.githubClient?.createInstallationToken) {
    githubToken = await deps.githubClient.createInstallationToken(
      installationId,
    );
  }

  const repoFullName = `${owner}/${name}`;
  let capturedSandboxId: string | null = null;
  let capturedSource: "user" | "platform" = "user";
  let cloneResult: SandboxCloneResult | null = null;
  let installResult: SandboxInstallResult | null = null;
  let baselineResult: SandboxTestRunResult | null = null;

  const resolved = await resolveProviderCredential(
    deps.credRepo,
    input.userId,
    "e2b",
    { allowPlatformFallback: input.allowPlatformFallback },
  );
  if (!resolved.apiKey || resolved.source === "none") {
    throw new MissingE2bKeyError();
  }
  capturedSource = resolved.source;

  const knownSecrets = [resolved.apiKey, githubToken];

  const teardown: SandboxTeardownResult = {
    attempted: false,
    killed: false,
    durationMs: 0,
    error: null,
  };

  try {
    const outer = await withE2bSandbox(
      deps,
      {
        userId: input.userId,
        apiKey: resolved.apiKey,
        allowPlatformFallback: input.allowPlatformFallback,
        timeoutMs: input.sandboxTimeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS,
        metadata: {
          repo: repoFullName,
          branch: validatedBranch,
        },
        onTeardown: (result) => {
          Object.assign(teardown, result);
        },
      },
      async (sandbox) => {
        capturedSandboxId = sandbox.sandboxId;

        const prepared = await prepareSandboxRepository(sandbox, {
          owner,
          name,
          branch: validatedBranch,
          githubToken,
          ...(useDemoSeedFiles ? { seedFiles: getDemoSeedFiles() } : {}),
          installCommand: explicitInstall,
          testCommand: explicitTest,
          knownSecrets,
          commandTimeoutMs: input.commandTimeoutMs,
          now,
        });
        cloneResult = prepared.clone;
        installResult = prepared.install;

        const testRun = await runSandboxTestCommand(sandbox, {
          workdir: prepared.workdir,
          command: explicitTest ?? prepared.detectedTestCommand,
          timeoutMs: input.commandTimeoutMs,
          knownSecrets,
          now,
        });
        baselineResult = testRun;
        return testRun;
      },
    );

    Object.assign(teardown, outer.teardown);

    return {
      sandboxId: outer.sandboxId,
      credentialSource: capturedSource,
      repoFullName,
      branch: validatedBranch,
      status: outer.result.status,
      stage: "completed",
      clone: cloneResult,
      install: installResult,
      baseline: baselineResult,
      teardown,
      totalDurationMs: Math.max(0, now() - totalStart),
      errorMessage: null,
    };
  } catch (error) {
    if (error instanceof SandboxStageError && !input.throwOnStageError) {
      if (error.stage === "clone") {
        cloneResult = {
          ok: false,
          durationMs: error.durationMs,
          logs: error.logs,
        };
      } else if (error.stage === "install") {
        installResult = {
          status: "failed",
          command: error.command ?? explicitInstall,
          exitCode: error.exitCode,
          durationMs: error.durationMs,
          logs: error.logs,
        };
      }

      return {
        sandboxId: capturedSandboxId,
        credentialSource: capturedSource,
        repoFullName,
        branch: validatedBranch,
        status: "error",
        stage: error.stage,
        clone: cloneResult,
        install: installResult,
        baseline: baselineResult,
        teardown,
        totalDurationMs: Math.max(0, now() - totalStart),
        errorMessage: redactSecrets(error.message, knownSecrets),
      };
    }

    throw error;
  }
}
