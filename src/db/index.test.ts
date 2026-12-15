import { afterEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "./index";

describe("getDb", () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    await closeDb();
  });

  it("throws a clear error when DATABASE_URL is not configured", () => {
    vi.stubEnv("DATABASE_URL", "");

    expect(() => getDb()).toThrow("DATABASE_URL is not set");
  });
});
