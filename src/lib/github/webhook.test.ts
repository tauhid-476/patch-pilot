import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import {
  handleGitHubWebhook,
  verifyGitHubWebhookSignature,
  type EnqueueRepoPushInput,
  type WebhookDeliveryStore,
} from "./webhook";

const SECRET = "test-webhook-secret-123";

function signBody(body: string, secret = SECRET): string {
  const digest = createHmac("sha256", secret).update(body, "utf8").digest("hex");
  return `sha256=${digest}`;
}

function makeRepo(overrides?: Partial<RepositoryRecord>): RepositoryRecord {
  return {
    id: "22222222-2222-4222-8222-000000000001",
    userId: "user_1",
    installationId: 5001,
    githubRepoId: 4201,
    owner: "octocat",
    name: "demo-app",
    defaultBranch: "main",
    lastIndexedCommit: "commit-old",
    embeddingProvider: "openai",
    embeddingModel: "text-embedding-3-small",
    status: "indexed",
    chunkCount: 5,
    createdAt: new Date("2026-04-01T12:00:00.000Z"),
    ...overrides,
  };
}

function makeHarness(repos: RepositoryRecord[] = [makeRepo()]) {
  const claimedIds = new Set<string>();
  const enqueued: EnqueueRepoPushInput[] = [];

  const deliveryStore: WebhookDeliveryStore = {
    claimDelivery: vi.fn(async ({ deliveryId }) => {
      if (claimedIds.has(deliveryId)) {
        return false;
      }
      claimedIds.add(deliveryId);
      return true;
    }),
    releaseDelivery: vi.fn(async (deliveryId) => {
      claimedIds.delete(deliveryId);
    }),
  };

  const repoStore = {
    findRepositoryByGithubId: vi.fn(async (githubRepoId: number) => {
      return repos.find((r) => r.githubRepoId === githubRepoId) ?? null;
    }),
    findRepositoryByOwnerName: vi.fn(async (owner: string, name: string) => {
      return (
        repos.find((r) => r.owner === owner && r.name === name) ?? null
      );
    }),
  } as unknown as RepoStore;

  const enqueueRepoPush = vi.fn(async (input: EnqueueRepoPushInput) => {
    enqueued.push(input);
  });

  return { claimedIds, enqueued, deliveryStore, repoStore, enqueueRepoPush };
}

function makePushPayload(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    ref: "refs/heads/main",
    before: "commit-old",
    after: "commit-new-123",
    deleted: false,
    installation: { id: 5001 },
    repository: {
      id: 4201,
      name: "demo-app",
      full_name: "octocat/demo-app",
      default_branch: "main",
      owner: { login: "octocat" },
    },
    ...overrides,
  });
}

describe("verifyGitHubWebhookSignature", () => {
  it("accepts a valid sha256 HMAC signature", () => {
    const body = JSON.stringify({ hello: "world" });
    expect(verifyGitHubWebhookSignature(body, signBody(body), SECRET)).toBe(true);
  });

  it("rejects missing, malformed, wrong-secret, or tampered signatures", () => {
    const body = JSON.stringify({ hello: "world" });
    const sig = signBody(body);

    expect(verifyGitHubWebhookSignature(body, undefined, SECRET)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, "", SECRET)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, "sha1=deadbeef", SECRET)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, "sha256=not-hex", SECRET)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, "sha256=" + "00".repeat(32), SECRET)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, sig, "wrong-secret")).toBe(false);
    expect(verifyGitHubWebhookSignature(body + " ", sig, SECRET)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, sig, "")).toBe(false);
  });
});

describe("handleGitHubWebhook", () => {
  it("returns 503 when webhook secret is not configured", async () => {
    const harness = makeHarness();
    const rawBody = makePushPayload();
    const res = await handleGitHubWebhook(
      {
        webhookSecret: null,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      {
        rawBody,
        headers: {
          "x-hub-signature-256": signBody(rawBody),
          "x-github-delivery": "del-1",
          "x-github-event": "push",
        },
      },
    );

    expect(res.status).toBe(503);
    expect(harness.enqueueRepoPush).not.toHaveBeenCalled();
  });

  it("rejects invalid HMAC signatures with 401 before dedupe or enqueue", async () => {
    const harness = makeHarness();
    const rawBody = makePushPayload();
    const res = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      {
        rawBody,
        headers: {
          "x-hub-signature-256": "sha256=" + "ab".repeat(32),
          "x-github-delivery": "del-bad-sig",
          "x-github-event": "push",
        },
      },
    );

    expect(res.status).toBe(401);
    expect(harness.deliveryStore.claimDelivery).not.toHaveBeenCalled();
    expect(harness.enqueueRepoPush).not.toHaveBeenCalled();
  });

  it("rejects missing delivery/event headers and malformed JSON with 400", async () => {
    const harness = makeHarness();
    const rawBody = makePushPayload();

    const missingDelivery = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      {
        rawBody,
        headers: {
          "x-hub-signature-256": signBody(rawBody),
          "x-github-event": "push",
        },
      },
    );
    expect(missingDelivery.status).toBe(400);

    const badJson = "{not-json";
    const malformed = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      {
        rawBody: badJson,
        headers: {
          "x-hub-signature-256": signBody(badJson),
          "x-github-delivery": "del-json",
          "x-github-event": "push",
        },
      },
    );
    expect(malformed.status).toBe(400);
  });

  it("enqueues an Inngest re-index job on push to main and dedupes duplicate deliveryIds", async () => {
    const harness = makeHarness();
    const rawBody = makePushPayload();
    const headers = {
      "x-hub-signature-256": signBody(rawBody),
      "x-github-delivery": "del-push-1",
      "x-github-event": "push",
    };

    const first = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      { rawBody, headers },
    );

    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({
      ok: true,
      status: "queued",
      deliveryId: "del-push-1",
      repoId: "22222222-2222-4222-8222-000000000001",
      commitSha: "commit-new-123",
    });
    expect(harness.enqueued).toEqual([
      {
        deliveryId: "del-push-1",
        repoId: "22222222-2222-4222-8222-000000000001",
        userId: "user_1",
        installationId: 5001,
        owner: "octocat",
        name: "demo-app",
        branch: "main",
        commitSha: "commit-new-123",
      },
    ]);

    const duplicate = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      { rawBody, headers },
    );

    expect(duplicate.status).toBe(200);
    expect(duplicate.body).toEqual({
      ok: true,
      status: "duplicate",
      deliveryId: "del-push-1",
    });
    expect(harness.enqueueRepoPush).toHaveBeenCalledTimes(1);
  });

  it("ignores non-main pushes, branch deletions, tags, ping, and unconnected repos", async () => {
    const harness = makeHarness();

    const featureBody = makePushPayload({ ref: "refs/heads/feature/auth" });
    const featureRes = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      {
        rawBody: featureBody,
        headers: {
          "x-hub-signature-256": signBody(featureBody),
          "x-github-delivery": "del-feature",
          "x-github-event": "push",
        },
      },
    );
    expect(featureRes.status).toBe(200);
    expect(featureRes.body).toMatchObject({
      ok: true,
      status: "ignored",
      reason: "non_default_branch",
    });

    const deletedBody = makePushPayload({
      deleted: true,
      after: "0000000000000000000000000000000000000000",
    });
    const deletedRes = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      {
        rawBody: deletedBody,
        headers: {
          "x-hub-signature-256": signBody(deletedBody),
          "x-github-delivery": "del-deleted",
          "x-github-event": "push",
        },
      },
    );
    expect(deletedRes.status).toBe(200);
    expect(deletedRes.body).toMatchObject({ ok: true, status: "ignored" });

    const unknownRepoBody = makePushPayload({
      repository: {
        id: 9999,
        name: "unknown",
        full_name: "someone/unknown",
        owner: { login: "someone" },
      },
    });
    const unknownRes = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      {
        rawBody: unknownRepoBody,
        headers: {
          "x-hub-signature-256": signBody(unknownRepoBody),
          "x-github-delivery": "del-unknown",
          "x-github-event": "push",
        },
      },
    );
    expect(unknownRes.status).toBe(200);
    expect(unknownRes.body).toMatchObject({
      ok: true,
      status: "ignored",
      reason: "repository_not_connected",
    });

    const pingBody = JSON.stringify({ zen: "Keep it logically awesome." });
    const pingRes = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      {
        rawBody: pingBody,
        headers: {
          "x-hub-signature-256": signBody(pingBody),
          "x-github-delivery": "del-ping",
          "x-github-event": "ping",
        },
      },
    );
    expect(pingRes.status).toBe(200);
    expect(pingRes.body).toMatchObject({ ok: true, status: "pong" });
    expect(harness.enqueueRepoPush).not.toHaveBeenCalled();
  });

  it("releases the delivery claim if enqueueRepoPush fails so retries succeed", async () => {
    const harness = makeHarness();
    harness.enqueueRepoPush.mockRejectedValueOnce(new Error("Inngest unreachable"));
    const rawBody = makePushPayload();
    const headers = {
      "x-hub-signature-256": signBody(rawBody),
      "x-github-delivery": "del-retry-1",
      "x-github-event": "push",
    };

    const failed = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      { rawBody, headers },
    );
    expect(failed.status).toBe(500);
    expect(harness.deliveryStore.releaseDelivery).toHaveBeenCalledWith("del-retry-1");

    const retried = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        enqueueRepoPush: harness.enqueueRepoPush,
      },
      { rawBody, headers },
    );
    expect(retried.status).toBe(202);
    expect(harness.enqueued).toHaveLength(1);
  });
});
