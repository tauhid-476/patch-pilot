import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ExternalTimeoutError,
  isTimeoutError,
  withTimeout,
} from "./resilience";

describe("withTimeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves with the callback value when it finishes before the deadline", async () => {
    const result = await withTimeout("github", "get_install", 500, async (signal) => {
      expect(signal.aborted).toBe(false);
      return "ok";
    });

    expect(result).toBe("ok");
  });

  it("rejects with ExternalTimeoutError and aborts the signal when the deadline expires", async () => {
    vi.useFakeTimers();
    let observedAbort = false;

    const promise = withTimeout("e2b", "create_sandbox", 250, (signal) => {
      signal.addEventListener("abort", () => {
        observedAbort = true;
      });
      return new Promise<string>(() => {
        // Never resolves
      });
    });

    const assertion = expect(promise).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ExternalTimeoutError &&
        error.service === "e2b" &&
        error.operation === "create_sandbox" &&
        error.timeoutMs === 250 &&
        error.status === 504 &&
        error.code === "timeout",
    );

    await vi.advanceTimersByTimeAsync(250);
    await assertion;
    expect(observedAbort).toBe(true);
  });
});

describe("isTimeoutError", () => {
  it("recognizes ExternalTimeoutError, DOM TimeoutError, AbortError, undici codes, and 408/504 status", () => {
    expect(isTimeoutError(new ExternalTimeoutError("llm", "review", 100))).toBe(
      true,
    );
    expect(isTimeoutError(new DOMException("aborted", "TimeoutError"))).toBe(
      true,
    );
    expect(isTimeoutError(new DOMException("aborted", "AbortError"))).toBe(
      true,
    );
    expect(
      isTimeoutError(Object.assign(new Error("connect"), { code: "UND_ERR_CONNECT_TIMEOUT" })),
    ).toBe(true);
    expect(isTimeoutError({ status: 504 })).toBe(true);
    expect(isTimeoutError({ statusCode: 408 })).toBe(true);
    expect(
      isTimeoutError(
        new Error("wrapper", {
          cause: new DOMException("signal timed out", "TimeoutError"),
        }),
      ),
    ).toBe(true);

    expect(isTimeoutError(new Error("connection refused"))).toBe(false);
    expect(isTimeoutError({ status: 500 })).toBe(false);
  });
});
