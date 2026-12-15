import { describe, expect, it, vi } from "vitest";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("@/db", () => ({
  getDb: () => ({ execute }),
}));

import { GET } from "./route";

describe("GET /api/health", () => {
  it("returns 200 and connected when Postgres answers", async () => {
    execute.mockResolvedValueOnce([{ "?column?": 1 }]);

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({
      status: "connected",
      checks: { database: { status: "connected" } },
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("returns 503 and a degraded payload when Postgres rejects", async () => {
    execute.mockRejectedValueOnce(new Error("connect ECONNREFUSED 127.0.0.1"));

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toMatchObject({
      status: "degraded",
      checks: { database: { status: "disconnected", code: "error" } },
    });
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
  });

  it("returns 503 instead of crashing when DATABASE_URL is missing", async () => {
    execute.mockRejectedValueOnce(new Error("DATABASE_URL is not set"));

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.status).toBe("degraded");
  });
});
