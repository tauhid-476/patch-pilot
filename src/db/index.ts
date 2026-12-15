import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

type DbGlobal = {
  patchpilotSql?: ReturnType<typeof postgres>;
  patchpilotDb?: Database;
};

// Reuse the pool across HMR reloads in development.
const globalForDb = globalThis as unknown as DbGlobal;

/**
 * Returns a lazily-created Drizzle client backed by postgres.js.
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
  // prepare: false keeps queries compatible with PgBouncer transaction pooling.
  const sql = postgres(url, {
    max: 5,
    idle_timeout: 20,
    connect_timeout: 5,
    prepare: false,
  });

  const db = drizzle(sql, { schema });

  globalForDb.patchpilotSql = sql;
  globalForDb.patchpilotDb = db;

  return db;
}

/** Closes the pool. Useful in tests and scripts. */
export async function closeDb(): Promise<void> {
  const sql = globalForDb.patchpilotSql;
  globalForDb.patchpilotSql = undefined;
  globalForDb.patchpilotDb = undefined;
  if (sql) {
    await sql.end({ timeout: 5 });
  }
}

export { schema };
