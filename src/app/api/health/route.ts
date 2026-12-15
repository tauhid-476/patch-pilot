import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { checkHealth } from "@/lib/health";

export const dynamic = "force-dynamic";

/**
 * Liveness/readiness probe. Returns 200 when Postgres answers `select 1`,
 * 503 with a structured degraded payload otherwise. Never throws.
 */
export async function GET() {
  const report = await checkHealth(async () => {
    await getDb().execute(sql`select 1`);
  });

  return NextResponse.json(report, {
    status: report.status === "connected" ? 200 : 503,
    headers: { "cache-control": "no-store" },
  });
}
