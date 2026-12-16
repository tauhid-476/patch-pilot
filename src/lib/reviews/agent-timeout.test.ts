import { beforeEach, describe, expect, it, vi } from "vitest";

const { generateTextMock } = vi.hoisted(() => ({
  generateTextMock: vi.fn(),
}));

vi.mock("ai", async () => {
  const actual = await vi.importActual<typeof import("ai")>("ai");
  return {
    ...actual,
    generateText: generateTextMock,
  };
});

import {
  defaultGenerateStructuredReview,
  LlmCallError,
} from "./agent";

describe("defaultGenerateStructuredReview resilience", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
  });

  it("times out slow LLM requests with structured 504 LlmCallError and sanitized logging", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateTextMock.mockImplementationOnce(() => new Promise(() => {}));

    await expect(
      defaultGenerateStructuredReview({
        provider: "openai",
        model: "gpt-4.1",
        apiKey: "sk-proj-llm-timeout-secret-1234",
        system: "Review code",
        prompt: "diff",
        timeoutMs: 25,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof LlmCallError &&
        err.status === 504 &&
        err.code === "timeout" &&
        err.timedOut === true &&
        !err.message.includes("sk-proj-llm-timeout-secret-1234"),
    );

    const logged = errorSpy.mock.calls.flat().join("\n");
    expect(logged).toContain("review.llm_timeout");
    expect(logged).not.toContain("sk-proj-llm-timeout-secret-1234");
    errorSpy.mockRestore();
  });

  it("maps upstream LLM errors to structured LlmCallError without leaking raw keys", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateTextMock.mockRejectedValueOnce(
      new Error("Upstream failure for sk-proj-raw-secret-key-999"),
    );

    await expect(
      defaultGenerateStructuredReview({
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        apiKey: "sk-ant-raw-secret-key-999999",
        system: "Review code",
        prompt: "diff",
        timeoutMs: 1_000,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof LlmCallError &&
        err.status === 502 &&
        err.code === "provider_error" &&
        !err.message.includes("sk-ant-raw-secret-key-999999") &&
        !err.message.includes("sk-proj-raw-secret-key-999"),
    );

    const logged = errorSpy.mock.calls.flat().join("\n");
    expect(logged).toContain("review.llm_error");
    expect(logged).not.toContain("sk-ant-raw-secret-key-999999");
    errorSpy.mockRestore();
  });
});
