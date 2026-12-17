import { attachDatabasePool } from "@vercel/functions";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

type DbGlobal = {
  patchpilotPool?: Pool;
  patchpilotDb?: Database;
};

// Reuse the pool across HMR reloads in development and warm serverless invocations.
const globalForDb = globalThis as unknown as DbGlobal;

/**
 * Returns a lazily-created Drizzle client backed by node-postgres (`pg.Pool`).
 *
 * Throws when `DATABASE_URL` is missing so callers (health check, jobs) can
 * report a degraded state instead of crashing at import time. This keeps
 * `next build` and unit tests working without a live database.
 */
export function getDb(): Database {
  if (globalForDb.patchpilotDb) {
    return globalForDb.patchpilotDb;
  }

  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set");
  }

  // DATABASE_URL should be the Neon pooled connection string (-pooler host).
  // attachDatabasePool lets Vercel Fluid Compute reuse and cleanly drain idle connections.
  const pool = new Pool({
    connectionString: url,
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 5_000,
  });
  attachDatabasePool(pool);

  const db = drizzle(pool, { schema });

  globalForDb.patchpilotPool = pool;
  globalForDb.patchpilotDb = db;

  return db;
}

/** Closes the pool. Useful in tests and scripts. */
export async function closeDb(): Promise<void> {
  const pool = globalForDb.patchpilotPool;
  globalForDb.patchpilotPool = undefined;
  globalForDb.patchpilotDb = undefined;
  if (pool) {
    await pool.end();
  }
}

export { schema };
