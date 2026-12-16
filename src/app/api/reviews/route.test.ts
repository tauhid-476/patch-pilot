import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewListItem } from "@/lib/reviews/repository";

const { getServerSession, getReviewStore } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getReviewStore: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/reviews/repository", () => ({ getReviewStore }));

import { GET } from "./route";

describe("GET /api/reviews", () => {
  beforeEach(() => {
    getServerSession.mockReset();
    getReviewStore.mockReset();
  });

  it("requires authentication", async () => {
    getServerSession.mockResolvedValue(null);

    const res = await GET(new Request("http://localhost:3000/api/reviews"));
    expect(res.status).toBe(401);
  });

  it("validates query filters and returns serialized user reviews with changed files", async () => {
    getServerSession.mockResolvedValue({ user: { id: "user_1" } });

    const badRepoRes = await GET(
      new Request("http://localhost:3000/api/reviews?repoId=not-a-uuid"),
    );
    expect(badRepoRes.status).toBe(400);

    const badStatusRes = await GET(
      new Request("http://localhost:3000/api/reviews?status=bogus"),
    );
    expect(badStatusRes.status).toBe(400);

    const sampleItem: ReviewListItem = {
      id: "33333333-3333-4333-8333-000000000001",
      repoId: "22222222-2222-4222-8222-000000000001",
      repoOwner: "octocat",
      repoName: "demo-app",
      prNumber: 42,
      prTitle: "Harden auth middleware",
      commitSha: "abcdef1234567890",
      deliveryId: "del-1",
      baseBranch: "main",
      headBranch: "fix/auth",
      prUrl: "https://github.com/octocat/demo-app/pull/42",
      status: "pending",
      summary: null,
      errorMessage: null,
      changedFiles: [
        {
          oldPath: "src/auth.ts",
          newPath: "src/auth.ts",
          path: "src/auth.ts",
          status: "modified",
          additions: 4,
          deletions: 1,
          isBinary: false,
          hunks: [
            {
              header: "@@ -10,3 +10,6 @@",
              oldStart: 10,
              oldLines: 3,
              newStart: 10,
              newLines: 6,
              addedLineRange: { start: 11, end: 14 },
              removedLineRange: { start: 11, end: 11 },
              content: "-old\n+new",
              additions: 4,
              deletions: 1,
            },
          ],
        },
      ],
      findingsCount: 0,
      totalTokens: null,
      estimatedCostUsd: null,
      durationMs: null,
      createdAt: new Date("2026-04-03T10:00:00.000Z"),
    };

    const listReviewsByUser = vi.fn(async () => [sampleItem]);
    getReviewStore.mockReturnValue({ listReviewsByUser });

    const res = await GET(
      new Request(
        "http://localhost:3000/api/reviews?repoId=22222222-2222-4222-8222-000000000001&status=pending",
      ),
    );
    expect(res.status).toBe(200);
    expect(listReviewsByUser).toHaveBeenCalledWith("user_1", {
      repoId: "22222222-2222-4222-8222-000000000001",
      status: "pending",
    });

    const body = (await res.json()) as { reviews: Array<Record<string, unknown>> };
    expect(body.reviews).toHaveLength(1);
    expect(body.reviews[0]).toMatchObject({
      id: "33333333-3333-4333-8333-000000000001",
      repoFullName: "octocat/demo-app",
      prNumber: 42,
      status: "pending",
      diffSummary: {
        fileCount: 1,
        totalHunks: 1,
        totalAdditions: 4,
        totalDeletions: 1,
      },
      createdAt: "2026-04-03T10:00:00.000Z",
    });
  });
});
