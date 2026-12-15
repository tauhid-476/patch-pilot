import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getServerSession,
  requireServerSession,
  type SessionData,
} from "./session";

const fakeSession = {
  user: {
    id: "user_123",
    name: "Maya Chen",
    email: "maya@example.com",
    emailVerified: true,
    image: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  },
  session: {
    id: "sess_123",
    userId: "user_123",
    token: "tok_abc",
    expiresAt: new Date("2026-02-01T00:00:00Z"),
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ipAddress: null,
    userAgent: null,
  },
} satisfies SessionData;

describe("session guard", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it("returns null from getServerSession when DATABASE_URL is missing", async () => {
    delete process.env.DATABASE_URL;
    await expect(getServerSession()).resolves.toBeNull();
  });

  it("redirects to login when requireServerSession sees no active session", async () => {
    const redirectSpy = vi.fn((): never => {
      throw new Error("NEXT_REDIRECT:/login");
    });

    await expect(
      requireServerSession({
        readSession: async () => null,
        onUnauthenticated: redirectSpy,
      }),
    ).rejects.toThrow("NEXT_REDIRECT:/login");

    expect(redirectSpy).toHaveBeenCalledTimes(1);
  });

  it("returns the active session when authenticated", async () => {
    const redirectSpy = vi.fn((): never => {
      throw new Error("unexpected redirect");
    });

    const result = await requireServerSession({
      readSession: async () => fakeSession,
      onUnauthenticated: redirectSpy,
    });

    expect(result.user.id).toBe("user_123");
    expect(result.session.token).toBe("tok_abc");
    expect(redirectSpy).not.toHaveBeenCalled();
  });
});
