import { describe, expect, it } from "vitest";
import { checkDatabase, checkHealth } from "./health";

describe("checkDatabase", () => {
  it("reports connected with latency when the ping resolves", async () => {
    const result = await checkDatabase(async () => undefined);

    expect(result.status).toBe("connected");
    if (result.status === "connected") {
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it("reports a timeout instead of hanging when Postgres never answers", async () => {
    const result = await checkDatabase(() => new Promise(() => {}), 20);

    expect(result).toEqual({
      status: "disconnected",
      code: "timeout",
      message: "Database health check timed out after 20ms",
    });
  });

  it("does not leak driver error details (e.g. credentials)", async () => {
    const result = await checkDatabase(async () => {
      throw new Error("password=secret host=internal-db");
    });

    expect(result.status).toBe("disconnected");
    if (result.status === "disconnected") {
      expect(result.code).toBe("error");
      expect(result.message).toBe("Database connection failed");
      expect(result.message).not.toContain("secret");
    }
  });
});

describe("checkHealth", () => {
  it("is connected when the database responds", async () => {
    const report = await checkHealth(async () => undefined);

    expect(report.status).toBe("connected");
    expect(report.checks.database.status).toBe("connected");
    expect(new Date(report.timestamp).toString()).not.toBe("Invalid Date");
  });

  it("is degraded when the database is unreachable", async () => {
    const report = await checkHealth(async () => {
      throw new Error("connect ECONNREFUSED");
    });

    expect(report.status).toBe("degraded");
    expect(report.checks.database).toMatchObject({
      status: "disconnected",
      code: "error",
    });
  });
});
