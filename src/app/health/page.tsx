import Link from "next/link";
import { connection } from "next/server";
import { DatabaseStatus } from "@/components/database-status";
import { Button } from "@/components/ui/button";

export const metadata = {
  title: "Health · PatchPilot",
};

export default async function HealthPage() {
  await connection();

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">System health</h1>
        <p className="text-muted-foreground">
          Live dependency checks for the local development stack.
        </p>
      </div>

      <DatabaseStatus />

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" render={<Link href="/" />}>
          Back home
        </Button>
        <Button variant="ghost" render={<Link href="/api/health" />}>
          Raw JSON
        </Button>
      </div>
    </main>
  );
}
