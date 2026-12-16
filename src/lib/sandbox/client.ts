import {
  AuthenticationError,
  CommandExitError,
  RateLimitError,
  Sandbox,
  TimeoutError,
} from "e2b";

export const DEFAULT_SANDBOX_TIMEOUT_MS = 180_000;
export const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;

export type SandboxCommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
  error?: string;
};

export type SandboxCommandOptions = {
  cwd?: string;
  envs?: Record<string, string>;
  timeoutMs?: number;
};

export type SandboxInstance = {
  sandboxId: string;
  commands: {
    run(
      cmd: string,
      opts?: SandboxCommandOptions,
    ): Promise<SandboxCommandResult>;
  };
  files: {
    read(path: string): Promise<string>;
    write(path: string, content: string): Promise<void>;
  };
  kill(): Promise<boolean>;
};

export type CreateSandboxOptions = {
  apiKey: string;
  timeoutMs?: number;
  template?: string;
  envs?: Record<string, string>;
  metadata?: Record<string, string>;
};

export type SandboxClient = {
  create(opts: CreateSandboxOptions): Promise<SandboxInstance>;
};

export class SandboxAuthError extends Error {
  readonly status: number;

  constructor(
    message = "E2B rejected the configured API key. Update or validate your key in Settings.",
    status = 401,
  ) {
    super(message);
    this.name = "SandboxAuthError";
    this.status = status;
  }
}

export class SandboxUnavailableError extends Error {
  readonly status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "SandboxUnavailableError";
    this.status = status;
  }
}

function mapE2bError(error: unknown, operation: string): Error {
  if (
    error instanceof SandboxAuthError ||
    error instanceof SandboxUnavailableError
  ) {
    return error;
  }
  if (error instanceof AuthenticationError) {
    return new SandboxAuthError();
  }
  if (error instanceof RateLimitError) {
    return new SandboxUnavailableError(
      "E2B rate limit reached. Retry in a moment.",
      429,
    );
  }
  if (error instanceof TimeoutError) {
    return new SandboxUnavailableError(
      `E2B sandbox ${operation} timed out.`,
      504,
    );
  }
  if (
    error &&
    typeof error === "object" &&
    "status" in error &&
    typeof (error as { status: unknown }).status === "number"
  ) {
    const status = (error as { status: number }).status;
    if (status === 401 || status === 403) {
      return new SandboxAuthError(
        `E2B rejected the configured API key (HTTP ${status}). Update or validate your key in Settings.`,
        status,
      );
    }
    if (status === 429) {
      return new SandboxUnavailableError(
        "E2B rate limit reached. Retry in a moment.",
        429,
      );
    }
  }
  return new SandboxUnavailableError(
    `E2B sandbox ${operation} failed. Check your E2B key and retry.`,
    502,
  );
}

/**
 * Production E2B SDK adapter. Always passes the resolved API key explicitly so
 * BYOK keys are never bypassed by ambient environment variables.
 */
export function createE2bSandboxClient(): SandboxClient {
  return {
    async create(opts) {
      let sandbox: Sandbox;
      try {
        sandbox = await Sandbox.create({
          apiKey: opts.apiKey,
          timeoutMs: opts.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS,
          ...(opts.template ? { template: opts.template } : {}),
          ...(opts.envs ? { envs: opts.envs } : {}),
          ...(opts.metadata ? { metadata: opts.metadata } : {}),
        });
      } catch (error) {
        throw mapE2bError(error, "creation");
      }

      return {
        sandboxId: sandbox.sandboxId,
        commands: {
          async run(cmd, commandOpts) {
            try {
              const result = await sandbox.commands.run(cmd, {
                cwd: commandOpts?.cwd,
                envs: commandOpts?.envs,
                timeoutMs: commandOpts?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
              });
              return {
                exitCode: result.exitCode,
                stdout: result.stdout ?? "",
                stderr: result.stderr ?? "",
                error: result.error,
              };
            } catch (error) {
              if (error instanceof CommandExitError) {
                return {
                  exitCode: error.exitCode,
                  stdout: error.stdout ?? "",
                  stderr: error.stderr ?? "",
                  error: error.error,
                };
              }
              throw mapE2bError(error, "command execution");
            }
          },
        },
        files: {
          async read(path) {
            try {
              return await sandbox.files.read(path);
            } catch (error) {
              throw mapE2bError(error, "file read");
            }
          },
          async write(path, content) {
            try {
              await sandbox.files.write(path, content);
            } catch (error) {
              throw mapE2bError(error, "file write");
            }
          },
        },
        async kill() {
          return sandbox.kill();
        },
      };
    },
  };
}
