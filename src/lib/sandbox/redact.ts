const DEFAULT_MAX_LOG_CHARS = 32_000;
const ANSI_ESCAPE_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

const SECRET_PATTERNS: readonly RegExp[] = [
  /x-access-token:[^\s@]+@/gi,
  /(?:https?|postgres(?:ql)?):\/\/[^/\s:@]+:[^/\s@]+@/gi,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g,
  /\be2b_[A-Za-z0-9_-]{12,}\b/g,
  /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}\b/g,
  /\bAIza[A-Za-z0-9_-]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi,
];

/**
 * Redacts explicit secrets and common provider token formats from captured
 * sandbox stdout/stderr before persisting or returning logs.
 */
export function redactSecrets(
  text: string,
  knownSecrets: readonly (string | null | undefined)[] = [],
): string {
  if (!text) return "";

  let sanitized = text.replace(ANSI_ESCAPE_RE, "");
  for (const secret of knownSecrets) {
    if (typeof secret === "string" && secret.length >= 6) {
      sanitized = sanitized.split(secret).join("[REDACTED]");
    }
  }

  for (const pattern of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, (match) => {
      if (match.toLowerCase().startsWith("x-access-token:")) {
        return "x-access-token:[REDACTED]@";
      }
      if (match.toLowerCase().startsWith("bearer ")) {
        return "Bearer [REDACTED]";
      }
      if (/^(?:https?|postgres(?:ql)?):\/\//i.test(match)) {
        const schemeEnd = match.indexOf("://") + 3;
        return `${match.slice(0, schemeEnd)}[REDACTED]@`;
      }
      return "[REDACTED]";
    });
  }

  return sanitized;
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
