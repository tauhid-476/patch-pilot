import { createHmac, timingSafeEqual } from "node:crypto";

export const INSTALL_PENDING_COOKIE = "pp_gh_install_pending";
export const INSTALL_PENDING_TTL_MS = 15 * 60 * 1000;

function resolveSigningSecret(
  secretOverride?: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const candidate =
    secretOverride ??
    env.BETTER_AUTH_SECRET ??
    env.CREDENTIALS_ENCRYPTION_KEY ??
    "";
  const trimmed = candidate.trim();
  return trimmed ? trimmed : null;
}

function signPayload(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/**
 * Creates a signed, short-lived pending-install cookie value bound to `userId`
 * so the GitHub App setup callback can verify that this user initiated the flow.
 */
export function createPendingInstallCookie(
  userId: string,
  options: { nowMs?: number; secret?: string; env?: Record<string, string | undefined> } = {},
): string | null {
  const secret = resolveSigningSecret(options.secret, options.env);
  if (!secret || !userId) {
    return null;
  }

  const issuedAt = options.nowMs ?? Date.now();
  const encodedUser = Buffer.from(userId, "utf8").toString("base64url");
  const payload = `${encodedUser}.${issuedAt}`;
  const signature = signPayload(payload, secret);
  return `${payload}.${signature}`;
}

/**
 * Verifies a pending-install cookie against the expected `userId` and TTL.
 */
export function verifyPendingInstallCookie(
  cookieValue: string | undefined | null,
  expectedUserId: string,
  options: { nowMs?: number; secret?: string; env?: Record<string, string | undefined> } = {},
): boolean {
  if (!cookieValue || !expectedUserId) {
    return false;
  }

  const secret = resolveSigningSecret(options.secret, options.env);
  if (!secret) {
    return false;
  }

  const parts = cookieValue.split(".");
  if (parts.length !== 3) {
    return false;
  }

  const [encodedUser, issuedAtRaw, signatureHex] = parts;
  if (!encodedUser || !issuedAtRaw || !signatureHex) {
    return false;
  }

  const payload = `${encodedUser}.${issuedAtRaw}`;
  const expectedSigHex = signPayload(payload, secret);

  const providedBuf = Buffer.from(signatureHex, "hex");
  const expectedBuf = Buffer.from(expectedSigHex, "hex");
  if (
    providedBuf.length === 0 ||
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return false;
  }

  let decodedUser: string;
  try {
    decodedUser = Buffer.from(encodedUser, "base64url").toString("utf8");
  } catch {
    return false;
  }

  if (decodedUser !== expectedUserId) {
    return false;
  }

  const issuedAt = Number(issuedAtRaw);
  const nowMs = options.nowMs ?? Date.now();
  if (!Number.isFinite(issuedAt) || issuedAt > nowMs + 60_000) {
    return false;
  }

  return nowMs - issuedAt <= INSTALL_PENDING_TTL_MS;
}
