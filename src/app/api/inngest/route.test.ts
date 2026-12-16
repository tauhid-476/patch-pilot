import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET, POST, PUT } from "./route";

describe("/api/inngest route", () => {
  const origDev = process.env.INNGEST_DEV;

  afterAll(() => {
    if (origDev === undefined) delete process.env.INNGEST_DEV;
    else process.env.INNGEST_DEV = origDev;
  });

  beforeEach(() => {
    process.env.INNGEST_DEV = "1";
  });

  it("exports GET, POST, and PUT Inngest serve handlers and responds to introspection", async () => {
    expect(typeof GET).toBe("function");
    expect(typeof POST).toBe("function");
    expect(typeof PUT).toBe("function");

    const req = new NextRequest("http://localhost:3000/api/inngest", {
      method: "GET",
    });
    const res = await GET(req, {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      function_count?: number;
      mode?: string;
    };
    expect(body.mode).toBe("dev");
    expect(body.function_count).toBeGreaterThanOrEqual(1);
  });
});
