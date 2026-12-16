import { beforeEach, describe, expect, it, vi } from "vitest";
import { DemoRateLimitError } from "@/lib/demo/rate-limit";
import { DemoConfigurationError } from "@/lib/demo/service";

const {
  getServerSession,
  getRepoStore,
  getChunkStore,
  getReviewStore,
  getDemoRunStore,
  getCredentialRepository,
  getAiPreferencesRepository,
  getEmbeddingsClient,
  triggerDemoReview,
  inngestSend,
} = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  getRepoStore: vi.fn(),
  getChunkStore: vi.fn(),
  getReviewStore: vi.fn(),
  getDemoRunStore: vi.fn(),
  getCredentialRepository: vi.fn(),
  getAiPreferencesRepository: vi.fn(),
  getEmbeddingsClient: vi.fn(),
  triggerDemoReview: vi.fn(),
  inngestSend: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getServerSession }));
vi.mock("@/lib/repos/repository", () => ({ getRepoStore }));
vi.mock("@/lib/indexing/repository", () => ({ getChunkStore }));
vi.mock("@/lib/reviews/repository", () => ({ getReviewStore }));
vi.mock("@/lib/demo/rate-limit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/demo/rate-limit")>(
    "@/lib/demo/rate-limit",
  );
  return { ...actual, getDemoRunStore };
});
vi.mock("@/lib/credentials/repository", () => ({ getCredentialRepository }));
vi.mock("@/lib/credentials/preferences-repository", () => ({
  getAiPreferencesRepository,
}));
vi.mock("@/lib/embeddings/client", () => ({ getEmbeddingsClient }));
vi.mock("@/lib/demo/service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/demo/service")>(
    "@/lib/demo/service",
  );
  return { ...actual, triggerDemoReview };
});
vi.mock("@/lib/inngest/client", () => ({
  inngest: { send: inngestSend },
}));

import { POST } from "./route";

describe("POST /api/demo", () => {
  beforeEach(() => {
    getServerSession.mockReset();
    getServerSession.mockResolvedValue({ user: { id: "user_demo_1" } });
    triggerDemoReview.mockReset();
    inngestSend.mockReset();
  });

  it("requires an authenticated session", async () => {
    getServerSession.mockResolvedValue(null);

    const response = await POST();
    expect(response.status).toBe(401);
  });

  it("triggers the demo pipeline and returns 201 with the created reviewId", async () => {
    triggerDemoReview.mockImplementation(async (deps) => {
      await deps.enqueueAiReview({
        reviewId: "33333333-3333-4333-8333-000000000099",
        repoId: "22222222-2222-4222-8222-000000000099",
        userId: "user_demo_1",
        allowPlatformFallback: true,
      });
      return {
        reviewId: "33333333-3333-4333-8333-000000000099",
        repoId: "22222222-2222-4222-8222-000000000099",
        repoFullName: "patchpilot-demo/checkout-guard",
        prNumber: 1,
        status: "pending",
        llmSource: "platform",
        e2bSource: "platform",
      };
    });

    const response = await POST();
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body).toMatchObject({
      reviewId: "33333333-3333-4333-8333-000000000099",
      repoFullName: "patchpilot-demo/checkout-guard",
      llmSource: "platform",
      e2bSource: "platform",
    });
    expect(inngestSend).toHaveBeenCalledTimes(1);
    expect(inngestSend).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "review/ai.requested",
        data: expect.objectContaining({
          allowPlatformFallback: true,
        }),
      }),
    );
  });

  it("maps DemoRateLimitError to 429 with Retry-After and activeReviewId", async () => {
    triggerDemoReview.mockRejectedValue(
      new DemoRateLimitError("Demo cooldown active. Wait 42s.", {
        retryAfterSeconds: 42,
        activeReviewId: "33333333-3333-4333-8333-000000000010",
      }),
    );

    const response = await POST();
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect(body).toEqual({
      error: "Demo cooldown active. Wait 42s.",
      retryAfterSeconds: 42,
      activeReviewId: "33333333-3333-4333-8333-000000000010",
    });
  });

  it("maps DemoConfigurationError to 503", async () => {
    triggerDemoReview.mockRejectedValue(
      new DemoConfigurationError("Demo Mode requires PLATFORM_E2B_API_KEY."),
    );

    const response = await POST();
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.error).toContain("PLATFORM_E2B_API_KEY");
  });
});
