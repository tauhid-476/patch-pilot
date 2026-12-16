export class ExternalTimeoutError extends Error {
  readonly service: string;
  readonly operation: string;
  readonly timeoutMs: number;
  readonly status = 504;
  readonly code = "timeout" as const;

  constructor(service: string, operation: string, timeoutMs: number) {
    super(`${service} ${operation} timed out after ${timeoutMs}ms.`);
    this.name = "ExternalTimeoutError";
    this.service = service;
    this.operation = operation;
    this.timeoutMs = timeoutMs;
  }
}

const TIMEOUT_ERROR_CODES = new Set([
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "ABORT_ERR",
]);

/**
 * Detects timeout and abort failures thrown by fetch, AbortSignal.timeout,
 * Octokit, AI SDK, E2B SDK, or `withTimeout`.
 */
export function isTimeoutError(error: unknown): boolean {
  if (error instanceof ExternalTimeoutError) {
    return true;
  }
  if (!error || typeof error !== "object") {
    return false;
  }

  const record = error as {
    name?: unknown;
    code?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
    cause?: unknown;
  };

  if (record.name === "TimeoutError" || record.name === "AbortError") {
    return true;
  }
  if (typeof record.code === "string" && TIMEOUT_ERROR_CODES.has(record.code)) {
    return true;
  }
  if (
    record.status === 408 ||
    record.status === 504 ||
    record.statusCode === 408 ||
    record.statusCode === 504
  ) {
    return true;
  }
  if (
    typeof record.message === "string" &&
    /\btimed?\s*out\b/i.test(record.message) &&
    typeof record.name === "string" &&
    record.name.toLowerCase().includes("timeout")
  ) {
    return true;
  }
  if (record.cause && record.cause !== error) {
    return isTimeoutError(record.cause);
  }

  return false;
}

/**
 * Enforces an explicit deadline on an async external call, aborting the
 * provided `AbortSignal` and rejecting with `ExternalTimeoutError` if exceeded.
 */
export async function withTimeout<T>(
  service: string,
  operation: string,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const effectiveTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.ceil(timeoutMs) : 1;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const err = new ExternalTimeoutError(
        service,
        operation,
        effectiveTimeoutMs,
      );
      controller.abort(err);
      reject(err);
    }, effectiveTimeoutMs);
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
