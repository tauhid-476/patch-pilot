import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import type { PrReviewRecord, ReviewStore } from "@/lib/reviews/repository";
import {
  handleGitHubWebhook,
  verifyGitHubWebhookSignature,
  type EnqueuePullRequestInput,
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
  const claimedDeliveries = new Map<
    string,
    { event: string; action: string | null; repositoryFullName: string | null; commitSha: string | null }
  >();
  const enqueued: EnqueueRepoPushInput[] = [];
  const enqueuedPrs: EnqueuePullRequestInput[] = [];
  const existingReviews: PrReviewRecord[] = [];

  const deliveryStore: WebhookDeliveryStore = {
    claimDelivery: vi.fn(async (input) => {
      if (claimedDeliveries.has(input.deliveryId)) {
        return false;
      }
      claimedDeliveries.set(input.deliveryId, {
        event: input.event,
        action: input.action ?? null,
        repositoryFullName: input.repositoryFullName ?? null,
        commitSha: input.commitSha ?? null,
      });
      return true;
    }),
    releaseDelivery: vi.fn(async (deliveryId) => {
      claimedDeliveries.delete(deliveryId);
    }),
    hasAcceptedPullRequestCommit: vi.fn(
      async (repositoryFullName, commitSha, excludeDeliveryId) => {
        for (const [id, entry] of claimedDeliveries.entries()) {
          if (excludeDeliveryId && id === excludeDeliveryId) continue;
          if (
            entry.event === "pull_request" &&
            (entry.action === "opened" || entry.action === "synchronize") &&
            entry.repositoryFullName === repositoryFullName &&
            entry.commitSha === commitSha
          ) {
            return true;
          }
        }
        return false;
      },
    ),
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

  const reviewStore: Pick<ReviewStore, "findByRepoPrCommit"> = {
    findByRepoPrCommit: vi.fn(async (repoId, prNumber, commitSha) => {
      return (
        existingReviews.find(
          (r) =>
            r.repoId === repoId &&
            r.prNumber === prNumber &&
            r.commitSha === commitSha,
        ) ?? null
      );
    }),
  };

  const enqueueRepoPush = vi.fn(async (input: EnqueueRepoPushInput) => {
    enqueued.push(input);
  });

  const enqueuePullRequestReview = vi.fn(
    async (input: EnqueuePullRequestInput) => {
      enqueuedPrs.push(input);
    },
  );

  return {
    claimedDeliveries,
    enqueued,
    enqueuedPrs,
    existingReviews,
    deliveryStore,
    repoStore,
    reviewStore,
    enqueueRepoPush,
    enqueuePullRequestReview,
  };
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

function makePullRequestPayload(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    action: "opened",
    number: 42,
    pull_request: {
      number: 42,
      title: "Fix null dereference in auth middleware",
      html_url: "https://github.com/octocat/demo-app/pull/42",
      head: {
        sha: "pr-head-sha-001",
        ref: "fix/auth-null-check",
      },
      base: {
        ref: "main",
      },
    },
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

  it("accepts pull_request opened and synchronize actions and ignores other actions", async () => {
    const harness = makeHarness();

    const ignoredClosed = makePullRequestPayload({ action: "closed" });
    const closedRes = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        reviewStore: harness.reviewStore,
        enqueueRepoPush: harness.enqueueRepoPush,
        enqueuePullRequestReview: harness.enqueuePullRequestReview,
      },
      {
        rawBody: ignoredClosed,
        headers: {
          "x-hub-signature-256": signBody(ignoredClosed),
          "x-github-delivery": "del-pr-closed",
          "x-github-event": "pull_request",
        },
      },
    );
    expect(closedRes.status).toBe(200);
    expect(closedRes.body).toMatchObject({
      ok: true,
      status: "ignored",
      reason: "unsupported_pr_action",
      action: "closed",
    });
    expect(harness.enqueuedPrs).toHaveLength(0);

    // Even after a "labeled" event for the same commitSha, "opened" is still accepted.
    const ignoredLabeled = makePullRequestPayload({ action: "labeled" });
    const labeledRes = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        reviewStore: harness.reviewStore,
        enqueueRepoPush: harness.enqueueRepoPush,
        enqueuePullRequestReview: harness.enqueuePullRequestReview,
      },
      {
        rawBody: ignoredLabeled,
        headers: {
          "x-hub-signature-256": signBody(ignoredLabeled),
          "x-github-delivery": "del-pr-labeled",
          "x-github-event": "pull_request",
        },
      },
    );
    expect(labeledRes.status).toBe(200);
    expect(labeledRes.body).toMatchObject({
      status: "ignored",
      reason: "unsupported_pr_action",
    });

    const openedBody = makePullRequestPayload({ action: "opened" });
    const openedRes = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        reviewStore: harness.reviewStore,
        enqueueRepoPush: harness.enqueueRepoPush,
        enqueuePullRequestReview: harness.enqueuePullRequestReview,
      },
      {
        rawBody: openedBody,
        headers: {
          "x-hub-signature-256": signBody(openedBody),
          "x-github-delivery": "del-pr-opened",
          "x-github-event": "pull_request",
        },
      },
    );
    expect(openedRes.status).toBe(202);
    expect(openedRes.body).toMatchObject({
      ok: true,
      status: "queued",
      deliveryId: "del-pr-opened",
      repoId: "22222222-2222-4222-8222-000000000001",
      prNumber: 42,
      commitSha: "pr-head-sha-001",
      action: "opened",
    });

    const syncBody = makePullRequestPayload({
      action: "synchronize",
      pull_request: {
        number: 42,
        title: "Fix null dereference in auth middleware",
        html_url: "https://github.com/octocat/demo-app/pull/42",
        head: { sha: "pr-head-sha-002", ref: "fix/auth-null-check" },
        base: { ref: "main" },
      },
    });
    const syncRes = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        reviewStore: harness.reviewStore,
        enqueueRepoPush: harness.enqueueRepoPush,
        enqueuePullRequestReview: harness.enqueuePullRequestReview,
      },
      {
        rawBody: syncBody,
        headers: {
          "x-hub-signature-256": signBody(syncBody),
          "x-github-delivery": "del-pr-sync",
          "x-github-event": "pull_request",
        },
      },
    );
    expect(syncRes.status).toBe(202);
    expect(harness.enqueuedPrs).toHaveLength(2);
    expect(harness.enqueuedPrs[1]).toMatchObject({
      action: "synchronize",
      prNumber: 42,
      commitSha: "pr-head-sha-002",
      baseBranch: "main",
      headBranch: "fix/auth-null-check",
    });
  });

  it("dedupes pull_request webhooks by both deliveryId and commitSha", async () => {
    const harness = makeHarness();
    const openedBody = makePullRequestPayload({ action: "opened" });

    const first = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        reviewStore: harness.reviewStore,
        enqueueRepoPush: harness.enqueueRepoPush,
        enqueuePullRequestReview: harness.enqueuePullRequestReview,
      },
      {
        rawBody: openedBody,
        headers: {
          "x-hub-signature-256": signBody(openedBody),
          "x-github-delivery": "del-pr-1",
          "x-github-event": "pull_request",
        },
      },
    );
    expect(first.status).toBe(202);

    // Same deliveryId -> duplicate
    const sameDelivery = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        reviewStore: harness.reviewStore,
        enqueueRepoPush: harness.enqueueRepoPush,
        enqueuePullRequestReview: harness.enqueuePullRequestReview,
      },
      {
        rawBody: openedBody,
        headers: {
          "x-hub-signature-256": signBody(openedBody),
          "x-github-delivery": "del-pr-1",
          "x-github-event": "pull_request",
        },
      },
    );
    expect(sameDelivery.status).toBe(200);
    expect(sameDelivery.body).toEqual({
      ok: true,
      status: "duplicate",
      deliveryId: "del-pr-1",
    });

    // Different deliveryId, same commitSha (before DB row created) -> duplicate_commit
    const newDeliverySameCommit = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        reviewStore: harness.reviewStore,
        enqueueRepoPush: harness.enqueueRepoPush,
        enqueuePullRequestReview: harness.enqueuePullRequestReview,
      },
      {
        rawBody: openedBody,
        headers: {
          "x-hub-signature-256": signBody(openedBody),
          "x-github-delivery": "del-pr-2",
          "x-github-event": "pull_request",
        },
      },
    );
    expect(newDeliverySameCommit.status).toBe(200);
    expect(newDeliverySameCommit.body).toMatchObject({
      ok: true,
      status: "duplicate",
      reason: "duplicate_commit",
      deliveryId: "del-pr-2",
      commitSha: "pr-head-sha-001",
    });

    // Existing pr_reviews row for another commitSha -> duplicate_commit with reviewId
    harness.existingReviews.push({
      id: "33333333-3333-4333-8333-000000000001",
      repoId: "22222222-2222-4222-8222-000000000001",
      prNumber: 42,
      prTitle: "Existing PR",
      commitSha: "pr-head-sha-existing",
      deliveryId: "del-older",
      baseBranch: "main",
      headBranch: "feat/existing",
      prUrl: null,
      changedFiles: [],
      status: "pending",
      summary: null,
      errorMessage: null,
      totalTokens: null,
      estimatedCostUsd: null,
      durationMs: null,
      createdAt: new Date("2026-04-02T12:00:00.000Z"),
    });
    const existingCommitBody = makePullRequestPayload({
      action: "synchronize",
      pull_request: {
        number: 42,
        title: "Existing PR",
        head: { sha: "pr-head-sha-existing", ref: "feat/existing" },
        base: { ref: "main" },
      },
    });
    const existingCommitRes = await handleGitHubWebhook(
      {
        webhookSecret: SECRET,
        repoStore: harness.repoStore,
        deliveryStore: harness.deliveryStore,
        reviewStore: harness.reviewStore,
        enqueueRepoPush: harness.enqueueRepoPush,
        enqueuePullRequestReview: harness.enqueuePullRequestReview,
      },
      {
        rawBody: existingCommitBody,
        headers: {
          "x-hub-signature-256": signBody(existingCommitBody),
          "x-github-delivery": "del-pr-3",
          "x-github-event": "pull_request",
        },
      },
    );
    expect(existingCommitRes.status).toBe(200);
    expect(existingCommitRes.body).toMatchObject({
      ok: true,
      status: "duplicate",
      reason: "duplicate_commit",
      reviewId: "33333333-3333-4333-8333-000000000001",
    });
    expect(harness.enqueuedPrs).toHaveLength(1);
  });
});
