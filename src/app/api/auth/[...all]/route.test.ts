import { afterEach, describe, expect, it } from "vitest";
import { GET, POST } from "./route";

describe("/api/auth/[...all]", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it("returns 503 when DATABASE_URL is not configured", async () => {
    delete process.env.DATABASE_URL;

    const getRes = await GET(
      new Request("http://localhost:3000/api/auth/get-session"),
    );
    expect(getRes.status).toBe(503);
    expect(await getRes.json()).toEqual({
      error: "Auth database is not configured",
    });

    const postRes = await POST(
      new Request("http://localhost:3000/api/auth/sign-out", {
        method: "POST",
      }),
    );
    expect(postRes.status).toBe(503);
  });
});
