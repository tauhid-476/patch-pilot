import { describe, expect, it } from "vitest";
import {
  INSTALL_PENDING_TTL_MS,
  createPendingInstallCookie,
  verifyPendingInstallCookie,
} from "./install-state";

const SECRET = "test-install-state-secret-32-chars";

describe("github install state cookie", () => {
  it("verifies a freshly signed cookie for the same user", () => {
    const now = 1_700_000_000_000;
    const cookie = createPendingInstallCookie("user_123", {
      nowMs: now,
      secret: SECRET,
    });

    expect(cookie).toBeTruthy();
    expect(
      verifyPendingInstallCookie(cookie, "user_123", {
        nowMs: now + 5_000,
        secret: SECRET,
      }),
    ).toBe(true);
  });

  it("rejects cookies belonging to another user, tampered, or expired", () => {
    const now = 1_700_000_000_000;
    const cookie = createPendingInstallCookie("user_123", {
      nowMs: now,
      secret: SECRET,
    })!;

    expect(
      verifyPendingInstallCookie(cookie, "user_other", {
        nowMs: now + 1_000,
        secret: SECRET,
      }),
    ).toBe(false);

    expect(
      verifyPendingInstallCookie(`${cookie}00`, "user_123", {
        nowMs: now + 1_000,
        secret: SECRET,
      }),
    ).toBe(false);

    expect(
      verifyPendingInstallCookie(cookie, "user_123", {
        nowMs: now + INSTALL_PENDING_TTL_MS + 1,
        secret: SECRET,
      }),
    ).toBe(false);
  });

  it("returns null and fails closed when no secret is configured", () => {
    expect(
      createPendingInstallCookie("user_123", { env: {} }),
    ).toBeNull();
    expect(
      verifyPendingInstallCookie("abc.123.def", "user_123", { env: {} }),
    ).toBe(false);
  });
});
