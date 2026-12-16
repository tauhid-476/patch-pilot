import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewDetailRecord } from "@/lib/reviews/repository";

const { getServerSession, getReviewStore } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getReviewStore: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/reviews/repository", () => ({ getReviewStore }));

import { GET } from "./route";

describe("GET /api/reviews/[id]", () => {
  beforeEach(() => {
    getServerSession.mockReset();
    getReviewStore.mockReset();
  });

  it("requires authentication", async () => {
    getServerSession.mockResolvedValue(null);

    const res = await GET(
      new Request(
        "http://localhost:3000/api/reviews/33333333-3333-4333-8333-000000000001",
      ),
      { params: Promise.resolve({ id: "33333333-3333-4333-8333-000000000001" }) },
    );

    expect(res.status).toBe(401);
  });

  it("validates UUID format and returns 404 when review does not exist", async () => {
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });

    const invalidRes = await GET(
      new Request("http://localhost:3000/api/reviews/not-a-uuid"),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
    );
    expect(invalidRes.status).toBe(400);

    const findUserReviewById = vi.fn(async () => null);
    getReviewStore.mockReturnValue({ findUserReviewById });

    const missingRes = await GET(
      new Request(
        "http://localhost:3000/api/reviews/33333333-3333-4333-8333-000000000099",
      ),
      { params: Promise.resolve({ id: "33333333-3333-4333-8333-000000000099" }) },
    );
    expect(missingRes.status).toBe(404);
    expect(findUserReviewById).toHaveBeenCalledWith(
      "user_1",
      "33333333-3333-4333-8333-000000000099",
    );
  });

  it("returns serialized review detail with findings, sandbox runtime, and redacted logs", async () => {
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });

    const record: ReviewDetailRecord = {
      id: "33333333-3333-4333-8333-000000000001",
      repoId: "22222222-2222-4222-8222-000000000001",
      repoOwner: "octocat",
      repoName: "demo-app",
      repoStatus: "indexed",
      repoLastIndexedCommit: "abcdef1234567890",
      prNumber: 42,
      prTitle: "Harden auth middleware",
      commitSha: "abcdef1234567890",
      deliveryId: "del-1",
      baseBranch: "main",
      headBranch: "fix/auth",
      prUrl: "https://github.com/octocat/demo-app/pull/42",
      changedFiles: [],
      status: "completed",
      summary: "Found 1 critical auth bug.",
      errorMessage: null,
      totalTokens: 2150,
      estimatedCostUsd: "0.006400",
      durationMs: 2800,
      createdAt: new Date("2026-04-03T10:00:00.000Z"),
      findings: [
        {
          id: "44444444-4444-4444-8444-000000000001",
          reviewId: "33333333-3333-4333-8333-000000000001",
          filePath: "src/auth.ts",
          startLine: 10,
          endLine: 14,
          severity: "critical",
          category: "security",
          title: "Unsigned token bypass",
          explanation: "Rejects empty signatures.",
          proposedDiff:
            "--- a/src/auth.ts\n+++ b/src/auth.ts\n@@ -10,2 +10,2 @@\n-return true;\n+return false;",
          verificationStatus: "verified_pass",
          sandboxLogs:
            "=== Test Attempt 1 (PASSED, exit=0, 1240ms) ===\nToken ghp_1234567890abcdef1234567890",
          attempts: 1,
        },
      ],
    };

    const findUserReviewById = vi.fn(async () => record);
    getReviewStore.mockReturnValue({ findUserReviewById });

    const res = await GET(
      new Request(
        "http://localhost:3000/api/reviews/33333333-3333-4333-8333-000000000001",
      ),
      { params: Promise.resolve({ id: "33333333-3333-4333-8333-000000000001" }) },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      review: {
        id: string;
        sandboxRuntimeMs: number | null;
        findings: Array<{ sandboxLogs: string | null }>;
      };
    };

    expect(body.review.id).toBe("33333333-3333-4333-8333-000000000001");
    expect(body.review.sandboxRuntimeMs).toBe(1240);
    expect(body.review.findings[0]?.sandboxLogs).toContain("[REDACTED]");
    expect(body.review.findings[0]?.sandboxLogs).not.toContain(
      "ghp_1234567890abcdef1234567890",
    );
  });
});
