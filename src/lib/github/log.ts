import { logEvent } from "@/lib/logging";

type LogDetail = string | number | boolean | null | undefined;

/**
 * Structured error event with a fixed, sanitized shape. Callers pass only
 * event names, operation labels, status codes and counts — never private keys,
 * installation tokens, or raw secrets.
 */
export function logGitHubEvent(
  event: string,
  details: Record<string, LogDetail> = {},
): void {
  logEvent("error", event, details);
}
