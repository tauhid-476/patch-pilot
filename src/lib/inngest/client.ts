import { Inngest } from "inngest";

/**
 * Shared Inngest client for PatchPilot durable background jobs.
 *
 * Uses `INNGEST_DEV=1` in local development and `INNGEST_EVENT_KEY` /
 * `INNGEST_SIGNING_KEY` in production (never hardcoded).
 */
export const inngest = new Inngest({
  id: "patch-pilot",
});
