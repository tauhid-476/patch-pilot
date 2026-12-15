import { sql } from "drizzle-orm";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getDb } from "@/db";
import { checkHealth } from "@/lib/health";

/**
 * Server component that probes Postgres and renders the result. The parent
 * page must opt into dynamic rendering (e.g. `await connection()`).
 */
export async function DatabaseStatus() {
  const report = await checkHealth(async () => {
    await getDb().execute(sql`select 1`);
  });
  const database = report.checks.database;
  const connected = database.status === "connected";

  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          Database
          <Badge variant={connected ? "secondary" : "destructive"}>
            {connected ? "connected" : "degraded"}
          </Badge>
        </CardTitle>
        <CardDescription>
          {connected
            ? `Postgres answered select 1 in ${database.latencyMs} ms.`
            : database.message}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-muted-foreground">
        <p>
          Health API:{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
            /api/health
          </code>
        </p>
        <p>
          Set{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
            DATABASE_URL
          </code>{" "}
          to your Neon pooled connection string in{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">.env</code>
          , then apply migrations with{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
            pnpm db:migrate
          </code>
          .
        </p>
      </CardContent>
    </Card>
  );
}
