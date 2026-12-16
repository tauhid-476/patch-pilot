import {
  AuthenticationError,
  CommandExitError,
  RateLimitError,
  Sandbox,
  TimeoutError,
} from "e2b";
import { logEvent } from "@/lib/logging";
import { isTimeoutError, withTimeout } from "@/lib/resilience";

export const DEFAULT_SANDBOX_TIMEOUT_MS = 180_000;
export const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;
export const DEFAULT_SANDBOX_REQUEST_TIMEOUT_MS = 30_000;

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
  requestTimeoutMs?: number;
  template?: string;
  envs?: Record<string, string>;
  metadata?: Record<string, string>;
};

export type SandboxClient = {
  create(opts: CreateSandboxOptions): Promise<SandboxInstance>;
};

export type SandboxErrorCode =
  | "auth"
  | "rate_limit"
  | "timeout"
  | "unavailable";

export class SandboxAuthError extends Error {
  readonly status: number;
  readonly code = "auth" as const;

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
  readonly code: Exclude<SandboxErrorCode, "auth">;
  readonly timedOut: boolean;

  constructor(
    message: string,
    status = 502,
    options: { code?: Exclude<SandboxErrorCode, "auth"> } = {},
  ) {
    super(message);
    this.name = "SandboxUnavailableError";
    this.status = status;
    this.code =
      options.code ??
      (status === 504
        ? "timeout"
        : status === 429
          ? "rate_limit"
          : "unavailable");
    this.timedOut = this.code === "timeout";
  }
}

function mapE2bError(
  error: unknown,
  operation: string,
  knownSecrets: readonly (string | null | undefined)[] = [],
): Error {
  if (
    error instanceof SandboxAuthError ||
    error instanceof SandboxUnavailableError
  ) {
    return error;
  }
  if (error instanceof AuthenticationError) {
    logEvent(
      "error",
      "sandbox.api_error",
      { operation, status: 401, code: "auth", timedOut: false },
      knownSecrets,
    );
    return new SandboxAuthError();
  }
  if (error instanceof RateLimitError) {
    logEvent(
      "error",
      "sandbox.api_error",
      { operation, status: 429, code: "rate_limit", timedOut: false },
      knownSecrets,
    );
    return new SandboxUnavailableError(
      "E2B rate limit reached. Retry in a moment.",
      429,
      { code: "rate_limit" },
    );
  }
  if (error instanceof TimeoutError || isTimeoutError(error)) {
    logEvent(
      "error",
      "sandbox.api_error",
      { operation, status: 504, code: "timeout", timedOut: true },
      knownSecrets,
    );
    return new SandboxUnavailableError(
      `E2B sandbox ${operation} timed out.`,
      504,
      { code: "timeout" },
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
      logEvent(
        "error",
        "sandbox.api_error",
        { operation, status, code: "auth", timedOut: false },
        knownSecrets,
      );
      return new SandboxAuthError(
        `E2B rejected the configured API key (HTTP ${status}). Update or validate your key in Settings.`,
        status,
      );
    }
    if (status === 429) {
      logEvent(
        "error",
        "sandbox.api_error",
        { operation, status: 429, code: "rate_limit", timedOut: false },
        knownSecrets,
      );
      return new SandboxUnavailableError(
        "E2B rate limit reached. Retry in a moment.",
        429,
        { code: "rate_limit" },
      );
    }
  }
  logEvent(
    "error",
    "sandbox.api_error",
    { operation, status: 502, code: "unavailable", timedOut: false },
    knownSecrets,
  );
  return new SandboxUnavailableError(
    `E2B sandbox ${operation} failed. Check your E2B key and retry.`,
    502,
    { code: "unavailable" },
  );
}

/**
 * Production E2B SDK adapter. Always passes the resolved API key explicitly so
 * BYOK keys are never bypassed by ambient environment variables.
 */
export function createE2bSandboxClient(): SandboxClient {
  return {
    async create(opts) {
      const requestTimeoutMs =
        opts.requestTimeoutMs ?? DEFAULT_SANDBOX_REQUEST_TIMEOUT_MS;
      const knownSecrets = [opts.apiKey];
      let sandbox: Sandbox;
      try {
        sandbox = await withTimeout(
          "e2b",
          "creation",
          requestTimeoutMs,
          (signal) =>
            Sandbox.create({
              apiKey: opts.apiKey,
              timeoutMs: opts.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS,
              requestTimeoutMs,
              signal,
              ...(opts.template ? { template: opts.template } : {}),
              ...(opts.envs ? { envs: opts.envs } : {}),
              ...(opts.metadata ? { metadata: opts.metadata } : {}),
            }),
        );
      } catch (error) {
        throw mapE2bError(error, "creation", knownSecrets);
      }

      return {
        sandboxId: sandbox.sandboxId,
        commands: {
          async run(cmd, commandOpts) {
            const cmdTimeoutMs =
              commandOpts?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
            try {
              const result = await withTimeout(
                "e2b",
                "command execution",
                cmdTimeoutMs,
                (signal) =>
                  sandbox.commands.run(cmd, {
                    cwd: commandOpts?.cwd,
                    envs: commandOpts?.envs,
                    timeoutMs: cmdTimeoutMs,
                    signal,
                  }),
              );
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
              throw mapE2bError(error, "command execution", knownSecrets);
            }
          },
        },
        files: {
          async read(path) {
            try {
              return await withTimeout(
                "e2b",
                "file read",
                requestTimeoutMs,
                (signal) =>
                  sandbox.files.read(path, { requestTimeoutMs, signal }),
              );
            } catch (error) {
              throw mapE2bError(error, "file read", knownSecrets);
            }
          },
          async write(path, content) {
            try {
              await withTimeout(
                "e2b",
                "file write",
                requestTimeoutMs,
                (signal) =>
                  sandbox.files.write(path, content, {
                    requestTimeoutMs,
                    signal,
                  }),
              );
            } catch (error) {
              throw mapE2bError(error, "file write", knownSecrets);
            }
          },
        },
        async kill() {
          try {
            return await withTimeout(
              "e2b",
              "teardown",
              requestTimeoutMs,
              (signal) => sandbox.kill({ requestTimeoutMs, signal }),
            );
          } catch (error) {
            throw mapE2bError(error, "teardown", knownSecrets);
          }
        },
      };
    },
  };
}
