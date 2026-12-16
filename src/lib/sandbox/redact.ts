const DEFAULT_MAX_LOG_CHARS = 32_000;
const ANSI_ESCAPE_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

export const RUNTIME_SECRET_ENV_KEYS = [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "CREDENTIALS_ENCRYPTION_KEY",
  "BETTER_AUTH_SECRET",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_WEBHOOK_SECRET",
  "PLATFORM_OPENAI_API_KEY",
  "PLATFORM_ANTHROPIC_API_KEY",
  "PLATFORM_GOOGLE_API_KEY",
  "PLATFORM_EMBEDDINGS_API_KEY",
  "PLATFORM_E2B_API_KEY",
  "AI_GATEWAY_API_KEY",
  "E2B_API_KEY",
  "NEON_API_KEY",
  "INNGEST_EVENT_KEY",
  "INNGEST_SIGNING_KEY",
] as const;

const SECRET_PATTERNS: readonly RegExp[] = [
  /x-access-token:[^\s@]+@/gi,
  /(?:https?|postgres(?:ql)?):\/\/[^/\s:@]+:[^\s@]+@/gi,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g,
  /\be2b_[A-Za-z0-9_-]{12,}\b/g,
  /\bsk-(?:proj-|ant-|svcacct-)?[A-Za-z0-9_-]{12,}\b/g,
  /\bAIza[A-Za-z0-9_-]{20,}\b/g,
  /\bnapi_[A-Za-z0-9_-]{16,}\b/g,
  /\bvck_[A-Za-z0-9_-]{12,}\b/g,
  /\bsignkey-(?:prod|test)-[A-Za-z0-9_-]{12,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{12,}\b/gi,
  /\b(x-api-key|x-goog-api-key)\s*[:=]\s*["']?([^\s"',;}{]{10,})["']?/gi,
  /\b(password|pgpassword)\s*=\s*["']?([^\s"']{4,})["']?/gi,
];

/**
 * Collects configured runtime secret values from the environment so any
 * redaction pass automatically strips server credentials and Neon URLs even
 * when callers do not pass every env secret explicitly.
 */
export function getRuntimeKnownSecrets(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const secrets: string[] = [];
  for (const key of RUNTIME_SECRET_ENV_KEYS) {
    const raw = env[key];
    if (typeof raw !== "string") {
      continue;
    }
    const trimmed = raw.trim();
    if (trimmed.length >= 8) {
      secrets.push(trimmed);
      if (trimmed.includes("\\n")) {
        secrets.push(trimmed.replace(/\\n/g, "\n"));
      }
    }
  }
  return secrets;
}

/**
 * Redacts explicit secrets, configured runtime secrets, and common provider
 * token / connection-string formats from prompts, logs, error messages, and
 * captured sandbox output.
 */
export function redactSecrets(
  text: string,
  knownSecrets: readonly (string | null | undefined)[] = [],
  options: { includeRuntimeEnv?: boolean } = {},
): string {
  if (!text) return "";

  let sanitized = text.replace(ANSI_ESCAPE_RE, "");

  const allSecrets = new Set<string>();
  for (const secret of knownSecrets) {
    if (typeof secret === "string" && secret.length >= 6) {
      allSecrets.add(secret);
    }
  }
  if (options.includeRuntimeEnv !== false) {
    for (const secret of getRuntimeKnownSecrets()) {
      allSecrets.add(secret);
    }
  }

  // Replace longest secrets first so a shorter substring never leaves fragments behind.
  const orderedSecrets = [...allSecrets].sort((a, b) => b.length - a.length);
  for (const secret of orderedSecrets) {
    if (sanitized.includes(secret)) {
      sanitized = sanitized.split(secret).join("[REDACTED]");
    }
  }

  for (const pattern of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, (match, group1?: string) => {
      const lower = match.toLowerCase();
      if (lower.startsWith("x-access-token:")) {
        return "x-access-token:[REDACTED]@";
      }
      if (lower.startsWith("bearer ")) {
        return "Bearer [REDACTED]";
      }
      if (lower.startsWith("basic ")) {
        return "Basic [REDACTED]";
      }
      if (/^(?:https?|postgres(?:ql)?):\/\//i.test(match)) {
        const schemeEnd = match.indexOf("://") + 3;
        return `${match.slice(0, schemeEnd)}[REDACTED]@`;
      }
      if (group1 && /^(?:x-api-key|x-goog-api-key|password|pgpassword)$/i.test(group1)) {
        return `${group1}=[REDACTED]`;
      }
      return "[REDACTED]";
    });
  }

  return sanitized;
}

/**
 * Produces a safe, redacted error message from an unknown thrown value.
 */
export function sanitizeErrorMessage(
  error: unknown,
  fallback: string,
  knownSecrets: readonly (string | null | undefined)[] = [],
): string {
  const raw =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : fallback;
  const cleaned = redactSecrets(raw, knownSecrets).trim();
  return cleaned || fallback;
}

/**
 * Formats and bounds combined stdout/stderr output while redacting secrets.
 */
export function formatSandboxOutput(
  stdout: string,
  stderr: string,
  options: {
    knownSecrets?: readonly (string | null | undefined)[];
    maxChars?: number;
  } = {},
): string {
  const maxChars = options.maxChars ?? DEFAULT_MAX_LOG_CHARS;
  const cleanStdout = redactSecrets(stdout.trim(), options.knownSecrets);
  const cleanStderr = redactSecrets(stderr.trim(), options.knownSecrets);

  const parts: string[] = [];
  if (cleanStdout) parts.push(cleanStdout);
  if (cleanStderr) parts.push(`[stderr]\n${cleanStderr}`);
  const combined = parts.join("\n\n");

  if (combined.length <= maxChars) {
    return combined;
  }

  const headSize = Math.floor(maxChars * 0.35);
  const tailSize = maxChars - headSize - 64;
  return `${combined.slice(0, headSize)}\n\n...[truncated ${
    combined.length - headSize - tailSize
  } chars]...\n\n${combined.slice(combined.length - tailSize)}`;
}
