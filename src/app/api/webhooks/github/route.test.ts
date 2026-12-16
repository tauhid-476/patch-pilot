import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RepositoryRecord } from "@/lib/repos/repository";

const {
  getRepoStore,
  getReviewStore,
  getWebhookDeliveryStore,
  inngestSend,
} = vi.hoisted(() => ({
  getRepoStore: vi.fn(),
  getReviewStore: vi.fn(),
  getWebhookDeliveryStore: vi.fn(),
  inngestSend: vi.fn(),
}));

vi.mock("@/lib/repos/repository", () => ({ getRepoStore }));
vi.mock("@/lib/reviews/repository", () => ({ getReviewStore }));
vi.mock("@/lib/github/webhook", async () => {
  const actual = await vi.importActual<typeof import("@/lib/github/webhook")>(
    "@/lib/github/webhook",
  );
  return { ...actual, getWebhookDeliveryStore };
});
vi.mock("@/lib/inngest/client", () => ({
  inngest: { send: inngestSend },
}));

import { POST } from "./route";

const SECRET = "route-webhook-secret";

function sign(rawBody: string) {
  return `sha256=${createHmac("sha256", SECRET).update(rawBody, "utf8").digest("hex")}`;
}

describe("POST /api/webhooks/github", () => {
  const origWebhookSecret = process.env.GITHUB_APP_WEBHOOK_SECRET;

  afterAll(() => {
    if (origWebhookSecret === undefined) {
      delete process.env.GITHUB_APP_WEBHOOK_SECRET;
    } else {
      process.env.GITHUB_APP_WEBHOOK_SECRET = origWebhookSecret;
    }
  });

  beforeEach(() => {
    process.env.GITHUB_APP_WEBHOOK_SECRET = SECRET;
    inngestSend.mockReset();
    inngestSend.mockResolvedValue({ ids: ["evt-1"] });

    const claimed = new Set<string>();
    getWebhookDeliveryStore.mockReset();
    getWebhookDeliveryStore.mockReturnValue({
      claimDelivery: vi.fn(async ({ deliveryId }: { deliveryId: string }) => {
        if (claimed.has(deliveryId)) return false;
        claimed.add(deliveryId);
        return true;
      }),
      releaseDelivery: vi.fn(async (deliveryId: string) => {
        claimed.delete(deliveryId);
      }),
    });

    const repo: RepositoryRecord = {
      id: "22222222-2222-4222-8222-000000000001",
      userId: "user_1",
      installationId: 5001,
      githubRepoId: 4201,
      owner: "octocat",
      name: "demo-app",
      defaultBranch: "main",
      lastIndexedCommit: "commit-1",
      embeddingProvider: "openai",
      embeddingModel: "text-embedding-3-small",
      status: "indexed",
      chunkCount: 3,
      createdAt: new Date("2026-04-01T12:00:00.000Z"),
    };

    getRepoStore.mockReset();
    getRepoStore.mockReturnValue({
      findRepositoryByGithubId: vi.fn(async (id: number) =>
        id === 4201 ? repo : null,
      ),
      findRepositoryByOwnerName: vi.fn(async () => repo),
    });

    getReviewStore.mockReset();
    getReviewStore.mockReturnValue({
      findByRepoPrCommit: vi.fn(async () => null),
    });
  });

  it("rejects invalid HMAC signatures with 401", async () => {
    const rawBody = JSON.stringify({ ref: "refs/heads/main" });
    const req = new Request("http://localhost:3000/api/webhooks/github", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": "sha256=" + "ff".repeat(32),
        "x-github-delivery": "del-invalid",
        "x-github-event": "push",
      },
      body: rawBody,
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(inngestSend).not.toHaveBeenCalled();
  });

  it("accepts valid HMAC, dedupes deliveryId, and sends github/repo.push to Inngest", async () => {
    const rawBody = JSON.stringify({
      ref: "refs/heads/main",
      after: "commit-2",
      repository: {
        id: 4201,
        name: "demo-app",
        full_name: "octocat/demo-app",
        owner: { login: "octocat" },
      },
      installation: { id: 5001 },
    });

    const makeReq = () =>
      new Request("http://localhost:3000/api/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256": sign(rawBody),
          "x-github-delivery": "del-valid-1",
          "x-github-event": "push",
        },
        body: rawBody,
      });

    const first = await POST(makeReq());
    expect(first.status).toBe(202);
    expect(inngestSend).toHaveBeenCalledTimes(1);
    expect(inngestSend).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "github-push-del-valid-1",
        name: "github/repo.push",
        data: {
          deliveryId: "del-valid-1",
          repoId: "22222222-2222-4222-8222-000000000001",
          userId: "user_1",
          installationId: 5001,
          owner: "octocat",
          name: "demo-app",
          branch: "main",
          commitSha: "commit-2",
        },
      }),
    );

    const second = await POST(makeReq());
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({
      ok: true,
      status: "duplicate",
      deliveryId: "del-valid-1",
    });
    expect(inngestSend).toHaveBeenCalledTimes(1);
  });

  it("enqueues github/pull_request.review on pull_request opened and dedupes duplicate commitSha", async () => {
    const rawBody = JSON.stringify({
      action: "opened",
      number: 17,
      pull_request: {
        number: 17,
        title: "Add webhook parser",
        html_url: "https://github.com/octocat/demo-app/pull/17",
        head: { sha: "pr-sha-17", ref: "feat/pr-webhook" },
        base: { ref: "main" },
      },
      repository: {
        id: 4201,
        name: "demo-app",
        full_name: "octocat/demo-app",
        owner: { login: "octocat" },
      },
      installation: { id: 5001 },
    });

    const first = await POST(
      new Request("http://localhost:3000/api/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256": sign(rawBody),
          "x-github-delivery": "del-pr-route-1",
          "x-github-event": "pull_request",
        },
        body: rawBody,
      }),
    );

    expect(first.status).toBe(202);
    expect(inngestSend).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "github-pr-22222222-2222-4222-8222-000000000001-17-pr-sha-17",
        name: "github/pull_request.review",
        data: {
          deliveryId: "del-pr-route-1",
          repoId: "22222222-2222-4222-8222-000000000001",
          userId: "user_1",
          installationId: 5001,
          owner: "octocat",
          name: "demo-app",
          prNumber: 17,
          prTitle: "Add webhook parser",
          commitSha: "pr-sha-17",
          baseBranch: "main",
          headBranch: "feat/pr-webhook",
          prUrl: "https://github.com/octocat/demo-app/pull/17",
          action: "opened",
        },
      }),
    );

    getReviewStore.mockReturnValue({
      findByRepoPrCommit: vi.fn(async () => ({
        id: "review-existing-1",
      })),
    });

    const duplicateCommit = await POST(
      new Request("http://localhost:3000/api/webhooks/github", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256": sign(rawBody),
          "x-github-delivery": "del-pr-route-2",
          "x-github-event": "pull_request",
        },
        body: rawBody,
      }),
    );
    expect(duplicateCommit.status).toBe(200);
    expect(await duplicateCommit.json()).toMatchObject({
      ok: true,
      status: "duplicate",
      reason: "duplicate_commit",
      reviewId: "review-existing-1",
    });
    expect(inngestSend).toHaveBeenCalledTimes(1);
  });
});
