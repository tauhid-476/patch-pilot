import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { webhookDeliveries } from "@/db/schema";
import type { RepoStore, RepositoryRecord } from "@/lib/repos/repository";
import { logGitHubEvent } from "./log";

const ZERO_GIT_SHA = "0000000000000000000000000000000000000000";
const SHA256_SIGNATURE_PREFIX = "sha256=";
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;

export type HeaderBag =
  | Headers
  | Record<string, string | null | undefined>;

export type ClaimDeliveryInput = {
  deliveryId: string;
  event: string;
  action?: string | null;
  repositoryFullName?: string | null;
  commitSha?: string | null;
};

export type WebhookDeliveryStore = {
  claimDelivery(input: ClaimDeliveryInput): Promise<boolean>;
  releaseDelivery(deliveryId: string): Promise<void>;
};

export type EnqueueRepoPushInput = {
  deliveryId: string;
  repoId: string;
  userId: string;
  installationId: number;
  owner: string;
  name: string;
  branch: string;
  commitSha: string;
};

export type ParsedPushPayload = {
  ref: string;
  branch: string | null;
  deleted: boolean;
  afterSha: string | null;
  installationId: number | null;
  githubRepoId: number | null;
  owner: string | null;
  name: string | null;
  fullName: string | null;
};

export type HandleGitHubWebhookDeps = {
  webhookSecret: string | null;
  repoStore: RepoStore;
  deliveryStore: WebhookDeliveryStore;
  enqueueRepoPush: (input: EnqueueRepoPushInput) => Promise<void>;
};

export type WebhookHttpResult = {
  status: number;
  body: Record<string, unknown>;
};

function readHeader(headers: HeaderBag, name: string): string | null {
  if (headers instanceof Headers) {
    const value = headers.get(name);
    return value?.trim() || null;
  }

  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return value?.trim() || null;
    }
  }
  return null;
}

/**
 * Verifies GitHub's `X-Hub-Signature-256` HMAC-SHA256 signature against the
 * exact raw request payload bytes using constant-time comparison.
 */
export function verifyGitHubWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  secret: string,
): boolean {
  const trimmedSecret = secret.trim();
  if (!trimmedSecret || !signatureHeader) {
    return false;
  }

  const trimmedHeader = signatureHeader.trim();
  if (!trimmedHeader.startsWith(SHA256_SIGNATURE_PREFIX)) {
    return false;
  }

  const providedHex = trimmedHeader.slice(SHA256_SIGNATURE_PREFIX.length);
  if (!SHA256_HEX_PATTERN.test(providedHex)) {
    return false;
  }

  const expectedDigest = createHmac("sha256", trimmedSecret)
    .update(rawBody)
    .digest();
  const providedDigest = Buffer.from(providedHex, "hex");

  if (providedDigest.length !== expectedDigest.length) {
    return false;
  }

  return timingSafeEqual(providedDigest, expectedDigest);
}

export function createDrizzleWebhookDeliveryStore(
  db: Database,
): WebhookDeliveryStore {
  return {
    async claimDelivery(input) {
      const inserted = await db
        .insert(webhookDeliveries)
        .values({
          deliveryId: input.deliveryId,
          event: input.event,
          action: input.action ?? null,
          repositoryFullName: input.repositoryFullName ?? null,
          commitSha: input.commitSha ?? null,
        })
        .onConflictDoNothing({
          target: webhookDeliveries.deliveryId,
        })
        .returning({ id: webhookDeliveries.id });

      return inserted.length > 0;
    },

    async releaseDelivery(deliveryId) {
      await db
        .delete(webhookDeliveries)
        .where(eq(webhookDeliveries.deliveryId, deliveryId));
    },
  };
}

export function getWebhookDeliveryStore(): WebhookDeliveryStore {
  return createDrizzleWebhookDeliveryStore(getDb());
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function asPositiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  return null;
}

export function parsePushWebhookPayload(
  payload: Record<string, unknown>,
): ParsedPushPayload {
  const ref = asNonEmptyString(payload.ref) ?? "";
  const branch = ref.startsWith("refs/heads/")
    ? ref.slice("refs/heads/".length) || null
    : null;
  const rawAfter = asNonEmptyString(payload.after);
  const deleted = payload.deleted === true || rawAfter === ZERO_GIT_SHA;
  const afterSha = rawAfter && rawAfter !== ZERO_GIT_SHA ? rawAfter : null;

  const repoObj = asRecord(payload.repository);
  const ownerObj = asRecord(repoObj?.owner);
  const installationObj = asRecord(payload.installation);

  const fullName = asNonEmptyString(repoObj?.full_name);
  const nameFromFull =
    fullName && fullName.includes("/") ? fullName.split("/")[1] ?? null : null;
  const ownerFromFull =
    fullName && fullName.includes("/") ? fullName.split("/")[0] ?? null : null;

  return {
    ref,
    branch,
    deleted,
    afterSha,
    installationId: asPositiveNumber(installationObj?.id),
    githubRepoId: asPositiveNumber(repoObj?.id),
    owner:
      asNonEmptyString(ownerObj?.login) ??
      asNonEmptyString(ownerObj?.name) ??
      ownerFromFull,
    name: asNonEmptyString(repoObj?.name) ?? nameFromFull,
    fullName,
  };
}

function extractDeliveryMetadata(
  event: string,
  payload: Record<string, unknown>,
): {
  action: string | null;
  repositoryFullName: string | null;
  commitSha: string | null;
} {
  const action = asNonEmptyString(payload.action);
  const repoObj = asRecord(payload.repository);
  const repositoryFullName = asNonEmptyString(repoObj?.full_name);

  let commitSha: string | null = null;
  if (event === "push") {
    const after = asNonEmptyString(payload.after);
    if (after && after !== ZERO_GIT_SHA) {
      commitSha = after;
    }
  } else if (event === "pull_request") {
    const prObj = asRecord(payload.pull_request);
    const headObj = asRecord(prObj?.head);
    commitSha = asNonEmptyString(headObj?.sha);
  }

  return { action, repositoryFullName, commitSha };
}

async function resolveConnectedRepository(
  repoStore: RepoStore,
  parsed: ParsedPushPayload,
): Promise<RepositoryRecord | null> {
  if (parsed.githubRepoId && repoStore.findRepositoryByGithubId) {
    const byId = await repoStore.findRepositoryByGithubId(parsed.githubRepoId);
    if (byId) {
      return byId;
    }
  }

  if (parsed.owner && parsed.name) {
    return repoStore.findRepositoryByOwnerName(parsed.owner, parsed.name);
  }

  return null;
}

/**
 * Verifies, deduplicates, and routes incoming GitHub App webhooks.
 * Shared entrypoint designed for `push` (ticket 07) and future events (e.g. `pull_request` in ticket 08).
 */
export async function handleGitHubWebhook(
  deps: HandleGitHubWebhookDeps,
  input: { rawBody: string; headers: HeaderBag },
): Promise<WebhookHttpResult> {
  if (!deps.webhookSecret?.trim()) {
    return {
      status: 503,
      body: { error: "GitHub webhook secret is not configured." },
    };
  }

  const signature = readHeader(input.headers, "x-hub-signature-256");
  if (
    !verifyGitHubWebhookSignature(
      input.rawBody,
      signature,
      deps.webhookSecret,
    )
  ) {
    logGitHubEvent("github.webhook_invalid_signature");
    return {
      status: 401,
      body: { error: "Invalid webhook signature." },
    };
  }

  const deliveryId = readHeader(input.headers, "x-github-delivery");
  const event = readHeader(input.headers, "x-github-event");
  if (!deliveryId || !event) {
    return {
      status: 400,
      body: { error: "Missing required GitHub webhook headers." },
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(input.rawBody);
  } catch {
    return {
      status: 400,
      body: { error: "Webhook payload must be a JSON object." },
    };
  }

  const payload = asRecord(parsedJson);
  if (!payload) {
    return {
      status: 400,
      body: { error: "Webhook payload must be a JSON object." },
    };
  }

  const meta = extractDeliveryMetadata(event, payload);
  const claimed = await deps.deliveryStore.claimDelivery({
    deliveryId,
    event,
    action: meta.action,
    repositoryFullName: meta.repositoryFullName,
    commitSha: meta.commitSha,
  });

  if (!claimed) {
    logGitHubEvent("github.webhook_duplicate", {
      deliveryId,
      webhookEvent: event,
    });
    return {
      status: 200,
      body: { ok: true, status: "duplicate", deliveryId },
    };
  }

  if (event === "ping") {
    return {
      status: 200,
      body: { ok: true, status: "pong", deliveryId },
    };
  }

  if (event === "push") {
    const push = parsePushWebhookPayload(payload);
    if (!push.branch || push.deleted) {
      return {
        status: 200,
        body: {
          ok: true,
          status: "ignored",
          reason: push.deleted ? "branch_deleted" : "non_branch_ref",
          deliveryId,
        },
      };
    }

    const repo = await resolveConnectedRepository(deps.repoStore, push);
    if (!repo) {
      return {
        status: 200,
        body: {
          ok: true,
          status: "ignored",
          reason: "repository_not_connected",
          deliveryId,
        },
      };
    }

    const targetBranch = repo.defaultBranch || "main";
    if (push.branch !== targetBranch) {
      return {
        status: 200,
        body: {
          ok: true,
          status: "ignored",
          reason: "non_default_branch",
          deliveryId,
        },
      };
    }

    const installationId = repo.installationId ?? push.installationId;
    if (!installationId) {
      return {
        status: 200,
        body: {
          ok: true,
          status: "ignored",
          reason: "missing_installation",
          deliveryId,
        },
      };
    }

    try {
      await deps.enqueueRepoPush({
        deliveryId,
        repoId: repo.id,
        userId: repo.userId,
        installationId,
        owner: repo.owner,
        name: repo.name,
        branch: push.branch,
        commitSha: push.afterSha ?? "",
      });
    } catch {
      await deps.deliveryStore.releaseDelivery(deliveryId).catch(() => {});
      logGitHubEvent("github.webhook_enqueue_failed", {
        deliveryId,
        repoId: repo.id,
      });
      return {
        status: 500,
        body: { error: "Failed to enqueue background re-index job." },
      };
    }

    logGitHubEvent("github.webhook_push_queued", {
      deliveryId,
      repoId: repo.id,
    });
    return {
      status: 202,
      body: {
        ok: true,
        status: "queued",
        deliveryId,
        repoId: repo.id,
        commitSha: push.afterSha,
      },
    };
  }

  return {
    status: 200,
    body: {
      ok: true,
      status: "ignored",
      reason: "unsupported_event",
      event,
      deliveryId,
    },
  };
}
