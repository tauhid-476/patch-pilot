import { logEvent } from "@/lib/logging";

type LogDetail = string | number | boolean | null | undefined;

/**
 * Structured error event with a fixed, sanitized shape. Callers pass only
 * event names, providers, status codes and counts — never keys, ciphertext,
 * request bodies, or raw error messages.
 */
export function logCredentialEvent(
  event: string,
  details: Record<string, LogDetail> = {},
): void {
  logEvent("error", event, details);
}
