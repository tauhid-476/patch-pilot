import { and, count, desc, eq, gte } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { demoRuns } from "@/db/schema";
import type { ReviewStore } from "@/lib/reviews/repository";

export const DEMO_USER_COOLDOWN_SECONDS = 60;
export const DEMO_USER_MAX_PER_HOUR = 3;
export const DEMO_GLOBAL_MAX_PER_HOUR = 30;
export const DEMO_IN_FLIGHT_WINDOW_MS = 5 * 60_000;
const HOUR_MS = 60 * 60_000;

export class DemoRateLimitError extends Error {
  readonly retryAfterSeconds: number;
  readonly activeReviewId: string | null;

  constructor(
    message: string,
    options: { retryAfterSeconds?: number; activeReviewId?: string | null } = {},
  ) {
    super(message);
    this.name = "DemoRateLimitError";
    this.retryAfterSeconds = Math.max(
      1,
      Math.ceil(options.retryAfterSeconds ?? DEMO_USER_COOLDOWN_SECONDS),
    );
    this.activeReviewId = options.activeReviewId ?? null;
  }
}

export type DemoRunRecord = {
  id: string;
  reviewId: string | null;
  createdAt: Date;
};

export type DemoRunStore = {
  countRecentRunsByUser(userId: string, since: Date): Promise<number>;
  countRecentRunsGlobal(since: Date): Promise<number>;
  findLatestRunByUser(userId: string): Promise<DemoRunRecord | null>;
  recordRun(input: {
    userId: string;
    reviewId: string | null;
    createdAt?: Date;
  }): Promise<void>;
};

export type DemoRateLimitConfig = {
  userCooldownSeconds?: number;
  userMaxPerHour?: number;
  globalMaxPerHour?: number;
  inFlightWindowMs?: number;
};

export function createDrizzleDemoRunStore(db: Database): DemoRunStore {
  return {
    async countRecentRunsByUser(userId, since) {
      const [row] = await db
        .select({ total: count() })
        .from(demoRuns)
        .where(and(eq(demoRuns.userId, userId), gte(demoRuns.createdAt, since)));

      return Number(row?.total ?? 0);
    },

    async countRecentRunsGlobal(since) {
      const [row] = await db
        .select({ total: count() })
        .from(demoRuns)
        .where(gte(demoRuns.createdAt, since));

      return Number(row?.total ?? 0);
    },

    async findLatestRunByUser(userId) {
      const [row] = await db
        .select({
          id: demoRuns.id,
          reviewId: demoRuns.reviewId,
          createdAt: demoRuns.createdAt,
        })
        .from(demoRuns)
        .where(eq(demoRuns.userId, userId))
        .orderBy(desc(demoRuns.createdAt))
        .limit(1);

      return row ?? null;
    },

    async recordRun(input) {
      await db.insert(demoRuns).values({
        userId: input.userId,
        reviewId: input.reviewId,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      });
    },
  };
}

export function getDemoRunStore(): DemoRunStore {
  return createDrizzleDemoRunStore(getDb());
}

/**
 * Enforces in-flight deduplication, per-user cooldown + hourly cap, and
 * global platform hourly cap so Demo Mode cannot be abused to drain platform keys.
 */
export async function assertDemoRateLimit(
  deps: {
    demoStore: DemoRunStore;
    reviewStore: Pick<ReviewStore, "findActiveDemoReviewByUser">;
    now?: () => number;
  },
  userId: string,
  config: DemoRateLimitConfig = {},
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const cooldownSeconds =
    config.userCooldownSeconds ?? DEMO_USER_COOLDOWN_SECONDS;
  const userMaxPerHour = config.userMaxPerHour ?? DEMO_USER_MAX_PER_HOUR;
  const globalMaxPerHour = config.globalMaxPerHour ?? DEMO_GLOBAL_MAX_PER_HOUR;
  const inFlightWindowMs =
    config.inFlightWindowMs ?? DEMO_IN_FLIGHT_WINDOW_MS;

  if (deps.reviewStore.findActiveDemoReviewByUser) {
    const activeReview = await deps.reviewStore.findActiveDemoReviewByUser(
      userId,
      new Date(nowMs - inFlightWindowMs),
    );
    if (activeReview) {
      throw new DemoRateLimitError(
        "A demo review is already running for your workspace. Inspect the active run or wait for it to finish.",
        {
          retryAfterSeconds: 15,
          activeReviewId: activeReview.id,
        },
      );
    }
  }

  const latest = await deps.demoStore.findLatestRunByUser(userId);
  if (latest) {
    const elapsedMs = nowMs - latest.createdAt.getTime();
    const cooldownMs = cooldownSeconds * 1000;
    if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
      const remainingSeconds = Math.ceil((cooldownMs - elapsedMs) / 1000);
      throw new DemoRateLimitError(
        `Demo cooldown active. Wait ${remainingSeconds}s before starting another demo run.`,
        {
          retryAfterSeconds: remainingSeconds,
          activeReviewId: latest.reviewId,
        },
      );
    }
  }

  const hourAgo = new Date(nowMs - HOUR_MS);
  const [userHourlyCount, globalHourlyCount] = await Promise.all([
    deps.demoStore.countRecentRunsByUser(userId, hourAgo),
    deps.demoStore.countRecentRunsGlobal(hourAgo),
  ]);

  if (userHourlyCount >= userMaxPerHour) {
    throw new DemoRateLimitError(
      `Demo limit reached (${userMaxPerHour} runs per hour). Try again later or connect a repository with your own keys.`,
      {
        retryAfterSeconds: 15 * 60,
        activeReviewId: latest?.reviewId ?? null,
      },
    );
  }

  if (globalHourlyCount >= globalMaxPerHour) {
    throw new DemoRateLimitError(
      "Platform demo capacity is temporarily busy. Please try again in a few minutes.",
      {
        retryAfterSeconds: 10 * 60,
      },
    );
  }
}
