export type DatabaseHealth =
  | { status: "connected"; latencyMs: number }
  | {
      status: "disconnected";
      code: "timeout" | "error";
      message: string;
    };

export type HealthReport = {
  status: "connected" | "degraded";
  checks: { database: DatabaseHealth };
  timestamp: string;
};

export const DEFAULT_DB_TIMEOUT_MS = 2_000;

class HealthCheckTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Database health check timed out after ${timeoutMs}ms`);
    this.name = "HealthCheckTimeoutError";
  }
}

/**
 * Runs a database ping with a hard timeout and maps the outcome to a
 * structured health result. Never throws: a down database is a degraded
 * state, not a crash.
 */
export async function checkDatabase(
  ping: () => Promise<unknown>,
  timeoutMs: number = DEFAULT_DB_TIMEOUT_MS,
): Promise<DatabaseHealth> {
  const startedAt = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    await Promise.race([
      ping(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new HealthCheckTimeoutError(timeoutMs)),
          timeoutMs,
        );
      }),
    ]);

    return {
      status: "connected",
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    };
  } catch (error) {
    if (error instanceof HealthCheckTimeoutError) {
      return {
        status: "disconnected",
        code: "timeout",
        message: error.message,
      };
    }

    // Do not surface driver errors: they can contain connection strings.
    return {
      status: "disconnected",
      code: "error",
      message: "Database connection failed",
    };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/** Aggregates all dependency checks into one health report. */
export async function checkHealth(
  ping: () => Promise<unknown>,
  options: { timeoutMs?: number } = {},
): Promise<HealthReport> {
  const database = await checkDatabase(ping, options.timeoutMs);

  return {
    status: database.status === "connected" ? "connected" : "degraded",
    checks: { database },
    timestamp: new Date().toISOString(),
  };
}
