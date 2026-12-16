import { redactSecrets } from "@/lib/sandbox/redact";

export type LogLevel = "info" | "warn" | "error";

const SENSITIVE_META_KEY_RE =
  /^(?:api[_-]?key|token|secret|password|private[_-]?key|authorization|encrypted[_-]?value|connection[_-]?string|database[_-]?url)$/i;

const MAX_SANITIZE_DEPTH = 4;

function sanitizeLogValue(
  key: string | null,
  value: unknown,
  knownSecrets: readonly (string | null | undefined)[],
  depth: number,
): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    if (key && SENSITIVE_META_KEY_RE.test(key) && value.length > 0) {
      return "[REDACTED]";
    }
    return redactSecrets(value, knownSecrets);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSecrets(value.message, knownSecrets),
    };
  }
  if (depth >= MAX_SANITIZE_DEPTH) {
    return "[Truncated]";
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      sanitizeLogValue(null, item, knownSecrets, depth + 1),
    );
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const sanitized = sanitizeLogValue(
        childKey,
        childValue,
        knownSecrets,
        depth + 1,
      );
      if (sanitized !== undefined) {
        out[childKey] = sanitized;
      }
    }
    return out;
  }
  return redactSecrets(String(value), knownSecrets);
}

/**
 * Emits a single-line JSON structured log entry with consistent `timestamp`,
 * `level`, and `event` fields, while redacting any secrets from metadata.
 */
export function logEvent(
  level: LogLevel,
  event: string,
  meta: Record<string, unknown> = {},
  knownSecrets: readonly (string | null | undefined)[] = [],
): void {
  const sanitizedMeta = sanitizeLogValue(null, meta, knownSecrets, 0) as Record<
    string,
    unknown
  >;
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...sanitizedMeta,
  };
  console[level](JSON.stringify(payload));
}
