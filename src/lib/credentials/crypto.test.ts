import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  fingerprintSecret,
  keyHint,
  maskSecret,
  parseMasterKey,
} from "./crypto";

const MASTER_KEY = Buffer.from("11".repeat(32), "hex");
const MASTER_KEY_HEX = MASTER_KEY.toString("hex");
const MASTER_KEY_BASE64 = MASTER_KEY.toString("base64");
const API_KEY = "sk-live-0123456789abcdefSECRET";

describe("credential crypto", () => {
  it("round-trips a secret through AES-256-GCM", () => {
    const encrypted = encryptSecret(API_KEY, MASTER_KEY);

    expect(encrypted).not.toContain(API_KEY);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(decryptSecret(encrypted, MASTER_KEY)).toBe(API_KEY);
  });

  it("uses a fresh IV so encrypting the same key twice differs", () => {
    const first = encryptSecret(API_KEY, MASTER_KEY);
    const second = encryptSecret(API_KEY, MASTER_KEY);

    expect(first).not.toBe(second);
    expect(decryptSecret(first, MASTER_KEY)).toBe(API_KEY);
    expect(decryptSecret(second, MASTER_KEY)).toBe(API_KEY);
  });

  it("rejects tampered ciphertext and the wrong master key", () => {
    const encrypted = encryptSecret(API_KEY, MASTER_KEY);
    const parts = encrypted.split(":");
    const tampered = [...parts];
    tampered[3] = Buffer.from("tampered").toString("base64url");

    expect(() => decryptSecret(tampered.join(":"), MASTER_KEY)).toThrow(
      "Unable to decrypt credential",
    );
    expect(() =>
      decryptSecret(encrypted, Buffer.from("22".repeat(32), "hex")),
    ).toThrow("Unable to decrypt credential");
    expect(() => decryptSecret("not-a-payload", MASTER_KEY)).toThrow(
      "Unable to decrypt credential",
    );
  });

  it("binds ciphertext to its row with additional authenticated data", () => {
    const encrypted = encryptSecret(API_KEY, MASTER_KEY, "user_1:openai");

    expect(decryptSecret(encrypted, MASTER_KEY, "user_1:openai")).toBe(API_KEY);
    expect(() =>
      decryptSecret(encrypted, MASTER_KEY, "user_2:openai"),
    ).toThrow("Unable to decrypt credential");
    expect(() =>
      decryptSecret(encrypted, MASTER_KEY, "user_1:e2b"),
    ).toThrow("Unable to decrypt credential");
    expect(() => decryptSecret(encrypted, MASTER_KEY)).toThrow(
      "Unable to decrypt credential",
    );
  });

  it("parses a 32-byte master key from hex or base64 and rejects anything else", () => {
    expect(parseMasterKey(MASTER_KEY_HEX)).toEqual(MASTER_KEY);
    expect(parseMasterKey(MASTER_KEY_BASE64)).toEqual(MASTER_KEY);

    expect(() => parseMasterKey(undefined)).toThrow(
      "CREDENTIALS_ENCRYPTION_KEY is not set",
    );
    expect(() => parseMasterKey("")).toThrow(
      "CREDENTIALS_ENCRYPTION_KEY is not set",
    );
    expect(() => parseMasterKey("too-short")).toThrow(
      "CREDENTIALS_ENCRYPTION_KEY must be",
    );
    expect(() => parseMasterKey("!".repeat(44))).toThrow(
      "CREDENTIALS_ENCRYPTION_KEY must be",
    );
  });

  it("fingerprints deterministically without exposing the plaintext", () => {
    const fingerprint = fingerprintSecret(API_KEY, MASTER_KEY);

    expect(fingerprint).toBe(fingerprintSecret(API_KEY, MASTER_KEY));
    expect(fingerprint).not.toContain(API_KEY);
    expect(fingerprint).not.toBe(fingerprintSecret(`${API_KEY}x`, MASTER_KEY));
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(fingerprint).not.toBe(
      fingerprintSecret(API_KEY, Buffer.from("22".repeat(32), "hex")),
    );
  });

  it("masks a stored key and only exposes a short hint", () => {
    const hint = keyHint(API_KEY);

    expect(hint).toBe("CRET");
    expect(maskSecret(hint)).toBe("••••••••CRET");
    expect(maskSecret(null)).toBe("••••••••");
    expect(maskSecret(hint)).not.toContain(API_KEY);
  });
});
