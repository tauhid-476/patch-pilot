import Link from "next/link";
import { connection } from "next/server";
import { DatabaseStatus } from "@/components/database-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default async function Home() {
  await connection();

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-16">
      <div className="flex flex-col gap-3">
        <Badge variant="outline">Walking skeleton</Badge>
        <h1 className="text-3xl font-semibold tracking-tight">PatchPilot</h1>
        <p className="max-w-xl text-muted-foreground">
          Automated codebase reviewer and verified bug-fix agent. This build
          wires up Next.js, Postgres with pgvector, Drizzle, and shadcn/ui.
        </p>
      </div>

      <DatabaseStatus />

      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle>Next steps</CardTitle>
          <CardDescription>
            The walking skeleton is ready for the indexing and review
            pipelines.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Button render={<Link href="/health" />}>Health page</Button>
          <Button variant="outline" render={<Link href="/api/health" />}>
            Health JSON
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
