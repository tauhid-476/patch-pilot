import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "./proxy";

describe("dashboard proxy guard", () => {
  it("matches /dashboard and nested dashboard routes", () => {
    expect(config.matcher).toEqual(["/dashboard/:path*"]);
  });

  it("redirects unauthenticated dashboard requests to /login", () => {
    const request = new NextRequest("http://localhost:3000/dashboard");
    const response = proxy(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login",
    );
  });

  it("allows requests carrying a Better-Auth session cookie through", () => {
    const request = new NextRequest("http://localhost:3000/dashboard", {
      headers: {
        cookie: "better-auth.session_token=test-token-value",
      },
    });
    const response = proxy(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});
