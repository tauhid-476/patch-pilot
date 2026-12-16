import { beforeEach, describe, expect, it, vi } from "vitest";

const { createMock, runMock, readMock, writeMock, killMock } = vi.hoisted(() => ({
  createMock: vi.fn(),
  runMock: vi.fn(),
  readMock: vi.fn(),
  writeMock: vi.fn(),
  killMock: vi.fn(),
}));

vi.mock("e2b", () => {
  class MockSandboxError extends Error {}
  class MockCommandExitError extends MockSandboxError {
    exitCode: number;
    stdout: string;
    stderr: string;
    error?: string;
    constructor(result: {
      exitCode: number;
      stdout: string;
      stderr: string;
      error?: string;
    }) {
      super(result.error ?? `exit ${result.exitCode}`);
      this.exitCode = result.exitCode;
      this.stdout = result.stdout;
      this.stderr = result.stderr;
      this.error = result.error;
    }
  }
  class MockAuthenticationError extends Error {}
  class MockRateLimitError extends MockSandboxError {}
  class MockTimeoutError extends MockSandboxError {}

  return {
    Sandbox: { create: createMock },
    CommandExitError: MockCommandExitError,
    AuthenticationError: MockAuthenticationError,
    RateLimitError: MockRateLimitError,
    TimeoutError: MockTimeoutError,
  };
});

import { AuthenticationError, CommandExitError } from "e2b";
import { createE2bSandboxClient, SandboxAuthError } from "./client";

describe("createE2bSandboxClient", () => {
  beforeEach(() => {
    createMock.mockReset();
    runMock.mockReset();
    readMock.mockReset();
    writeMock.mockReset();
    killMock.mockReset();

    createMock.mockResolvedValue({
      sandboxId: "sbx_mock_123",
      commands: { run: runMock },
      files: { read: readMock, write: writeMock },
      kill: killMock,
    });
  });

  it("passes apiKey explicitly to Sandbox.create and returns non-zero CommandExitError as a structured result", async () => {
    runMock.mockRejectedValueOnce(
      new CommandExitError({
        exitCode: 1,
        stdout: "1 failing test",
        stderr: "AssertionError",
        error: "exit status 1",
      }),
    );
    killMock.mockResolvedValueOnce(true);

    const client = createE2bSandboxClient();
    const sandbox = await client.create({
      apiKey: "e2b_user_key_12345",
      timeoutMs: 60_000,
    });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: "e2b_user_key_12345",
        timeoutMs: 60_000,
      }),
    );

    const res = await sandbox.commands.run("npm test");
    expect(res).toEqual({
      exitCode: 1,
      stdout: "1 failing test",
      stderr: "AssertionError",
      error: "exit status 1",
    });

    expect(await sandbox.kill()).toBe(true);
  });

  it("maps E2B authentication errors to SandboxAuthError", async () => {
    createMock.mockRejectedValueOnce(new AuthenticationError("Invalid key"));

    const client = createE2bSandboxClient();
    await expect(
      client.create({ apiKey: "e2b_bad_key_12345" }),
    ).rejects.toBeInstanceOf(SandboxAuthError);
  });
});
