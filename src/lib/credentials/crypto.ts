import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";

export const CREDENTIALS_KEY_ENV = "CREDENTIALS_ENCRYPTION_KEY";

const ALGORITHM = "aes-256-gcm";
const PAYLOAD_VERSION = "v1";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;

const KEY_FORMAT_ERROR =
  "CREDENTIALS_ENCRYPTION_KEY must be a 32-byte base64 or 64-character hex string.";

function assertKeyLength(key: Buffer): Buffer {
  if (key.byteLength !== KEY_BYTES) {
    throw new Error(KEY_FORMAT_ERROR);
  }
  return key;
}

function decodeKey(raw: string): Buffer {
  const trimmed = raw.trim().replace(/=+$/, "");

  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return assertKeyLength(Buffer.from(trimmed, "hex"));
  }

  if (!/^[A-Za-z0-9+/]+$/.test(trimmed)) {
    throw new Error(KEY_FORMAT_ERROR);
  }

  const padded = trimmed + "=".repeat((4 - (trimmed.length % 4)) % 4);
  const key = assertKeyLength(Buffer.from(padded, "base64"));

  // Re-encoding rejects non-canonical or garbage input that Buffer.from
  // silently tolerates.
  if (key.toString("base64") !== padded) {
    throw new Error(KEY_FORMAT_ERROR);
  }

  return key;
}

/**
 * Reads the server master key used to encrypt BYOK credentials at rest.
 * Accepts a 32-byte base64 value or a 64-character hex string.
 */
export function parseMasterKey(raw: string | undefined): Buffer {
  if (!raw || raw.trim() === "") {
    throw new Error("CREDENTIALS_ENCRYPTION_KEY is not set");
  }

  return decodeKey(raw);
}

export function getMasterKey(): Buffer {
  return parseMasterKey(process.env[CREDENTIALS_KEY_ENV]);
}

function resolveKey(key?: Buffer | string): Buffer {
  if (Buffer.isBuffer(key)) {
    return assertKeyLength(key);
  }

  if (typeof key === "string") {
    return decodeKey(key);
  }

  return getMasterKey();
}

type AadCapable = { setAAD(buffer: Buffer): unknown };

function applyAad(cipher: AadCapable, aad?: string): void {
  if (aad !== undefined) {
    cipher.setAAD(Buffer.from(aad, "utf8"));
  }
}

/**
 * Encrypts a plaintext credential with AES-256-GCM. The returned payload is
 * `v1:<iv>:<auth-tag>:<ciphertext>` with base64url segments, so it is safe to
 * persist in a text column. `aad` binds the ciphertext to its row (for example
 * `${userId}:${provider}`), so it cannot be copied to another user/provider.
 */
export function encryptSecret(
  plaintext: string,
  masterKey?: Buffer | string,
  aad?: string,
): string {
  const key = resolveKey(masterKey);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  applyAad(cipher, aad);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    PAYLOAD_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

/**
 * Decrypts a payload produced by {@link encryptSecret}. Failures are collapsed
 * into one message so tampering, a wrong key, a mismatched row, and malformed
 * data are not distinguishable to callers and no plaintext leaks into errors.
 */
export function decryptSecret(
  payload: string,
  masterKey?: Buffer | string,
  aad?: string,
): string {
  try {
    const [version, ivPart, tagPart, ciphertextPart] = payload.split(":");
    if (
      version !== PAYLOAD_VERSION ||
      !ivPart ||
      !tagPart ||
      ciphertextPart === undefined
    ) {
      throw new Error("invalid payload");
    }

    const key = resolveKey(masterKey);
    const decipher = createDecipheriv(
      ALGORITHM,
      key,
      Buffer.from(ivPart, "base64url"),
      { authTagLength: AUTH_TAG_BYTES },
    );
    applyAad(decipher, aad);
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));

    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextPart, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Unable to decrypt credential");
  }
}

/**
 * Keyed, non-reversible fingerprint for integrity and change detection. HMAC
 * with the server master key keeps an attacker with database read access from
 * verifying guessed keys offline.
 */
export function fingerprintSecret(
  plaintext: string,
  masterKey?: Buffer | string,
): string {
  return createHmac("sha256", resolveKey(masterKey))
    .update(plaintext, "utf8")
    .digest("hex");
}

/** Last four characters of a key, safe to show as a masked hint. */
export function keyHint(plaintext: string): string {
  return plaintext.slice(-4);
}

/** Renders the masked state shown in the UI and API responses. */
export function maskSecret(hint?: string | null): string {
  return `••••••••${hint ?? ""}`;
}
