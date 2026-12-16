import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CornerMarks, SectionLabel } from "@/components/brand/blueprint";
import { DemoRunButton } from "@/components/demo/demo-run-button";
import { logCredentialEvent } from "@/lib/credentials/log";
import { getCredentialRepository } from "@/lib/credentials/repository";
import { listCredentials } from "@/lib/credentials/service";
import { logGitHubEvent } from "@/lib/github/log";
import { getRepoStore } from "@/lib/repos/repository";
import { getReviewStore } from "@/lib/reviews/repository";
import { requireServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Dashboard",
  description: "Authenticated PatchPilot engineering workspace.",
};

export default async function DashboardPage() {
  const session = await requireServerSession();
  const reviewStore = getReviewStore();
  const [credentials, repoCount, reviewCount, verifiedCount] = await Promise.all([
    listCredentials(getCredentialRepository(), session.user.id).catch(() => {
      logCredentialEvent("credentials.dashboard_count_failed");
      return [];
    }),
    getRepoStore()
      .countRepositories(session.user.id)
      .catch(() => {
        logGitHubEvent("repos.dashboard_count_failed");
        return 0;
      }),
    reviewStore
      .countReviewsByUser(session.user.id)
      .catch(() => {
        logGitHubEvent("reviews.dashboard_count_failed");
        return 0;
      }),
    reviewStore.countVerifiedFindingsByUser
      ? reviewStore.countVerifiedFindingsByUser(session.user.id).catch(() => 0)
      : Promise.resolve(0),
  ]);

  const metrics = [
    { label: "Connected repos", value: String(repoCount) },
    { label: "Reviews run", value: String(reviewCount) },
    { label: "Verified fixes", value: String(verifiedCount) },
    { label: "BYOK keys", value: String(credentials.length) },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 border-b border-paper/10 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <SectionLabel className="text-signal-400">Overview</SectionLabel>
          <h1 className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-paper-50 sm:text-3xl">
            Welcome, {session.user.name}
          </h1>
          <p className="mt-1.5 text-sm text-ink-400">
            Authenticated as{" "}
            <span className="font-mono text-xs text-ink-300">
              {session.user.email}
            </span>
          </p>
        </div>

        <Link
          href="/health"
          className="btn-hex inline-flex h-9 w-fit items-center gap-2 bg-ink-850 px-5 font-mono text-[11px] uppercase tracking-[0.14em] text-paper-50 transition-colors hover:bg-ink-800"
        >
          System health
          <ArrowRight className="size-3.5" />
        </Link>
      </div>

      {/* 4-cell Metrics Bar */}
      <section
        aria-label="Workspace metrics"
        className="grid grid-cols-2 border border-paper/10 bg-ink-900 sm:grid-cols-4 sm:divide-x sm:divide-paper/10"
      >
        {metrics.map((metric) => (
          <div
            key={metric.label}
            className="border-b border-paper/10 p-5 sm:border-b-0"
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
              {metric.label}
            </p>
            <p className="mt-2 font-mono text-2xl font-semibold text-paper-50">
              {metric.value}
            </p>
          </div>
        ))}
      </section>

      {/* 1-Click Demo Mode */}
      <section
        aria-label="1-Click Demo Mode"
        className="relative border border-signal-400/25 bg-ink-900 p-6"
      >
        <CornerMarks className="text-signal-400/60" />
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-2">
            <p className="mono-label text-[10px] text-signal-400">
              [ 1-Click Demo Mode · No GitHub App or BYOK Keys Required ]
            </p>
            <h2 className="text-lg font-medium tracking-[-0.02em] text-paper-50">
              Run the full AI review + E2B sandbox verification pipeline
            </h2>
            <p className="text-sm leading-relaxed text-ink-400">
              Seeds{" "}
              <span className="font-mono text-xs text-ink-200">
                patchpilot-demo/checkout-guard
              </span>{" "}
              with an intentional discount calculation bug and a Vitest suite
              (1 passing, 1 failing), reviews PR #1 with platform fallback keys,
              and verifies the fix inside an isolated E2B Firecracker microVM.
            </p>
          </div>
          <DemoRunButton size="default" />
        </div>
      </section>

      <section className="grid gap-5 md:grid-cols-3">
        <Link
          href="/dashboard/settings"
          className="group border border-paper/10 bg-ink-900 p-6 transition-colors hover:border-signal-400/40"
        >
          <p className="mono-label text-[10px] text-signal-400">
            [ Credentials ]
          </p>
          <h2 className="mt-3 text-lg font-medium tracking-[-0.02em] text-paper-50">
            BYOK Credentials Vault
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-400">
            {credentials.length > 0
              ? `${credentials.length} provider ${
                  credentials.length === 1 ? "key" : "keys"
                } stored and encrypted. Validate or replace them any time.`
              : "Store encrypted LLM, embeddings, and E2B sandbox keys with live connection validation."}
          </p>
          <span className="mt-4 inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-signal-400">
            {credentials.length > 0 ? "Manage credentials" : "Add a key"}
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </Link>

        <Link
          href="/dashboard/repos"
          className="group border border-paper/10 bg-ink-900 p-6 transition-colors hover:border-signal-400/40"
        >
          <p className="mono-label text-[10px] text-signal-400">
            [ Repositories ]
          </p>
          <h2 className="mt-3 text-lg font-medium tracking-[-0.02em] text-paper-50">
            Connect a GitHub Repository
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-400">
            {repoCount > 0
              ? `${repoCount} ${
                  repoCount === 1 ? "repository" : "repositories"
                } connected. Add more or manage GitHub App installations.`
              : "Install the PatchPilot GitHub App to connect repositories for AST indexing and verified PR reviews."}
          </p>
          <span className="mt-4 inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-signal-400">
            {repoCount > 0 ? "Manage repositories" : "Connect a repository"}
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </Link>

        <Link
          href="/dashboard/reviews"
          className="group border border-paper/10 bg-ink-900 p-6 transition-colors hover:border-signal-400/40"
        >
          <p className="mono-label text-[10px] text-signal-400">
            [ Reviews ]
          </p>
          <h2 className="mt-3 text-lg font-medium tracking-[-0.02em] text-paper-50">
            Pull Request Reviews
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-400">
            {reviewCount > 0
              ? `${reviewCount} ${
                  reviewCount === 1 ? "PR review" : "PR reviews"
                } recorded with parsed diffs and changed file hunks.`
              : "Inspect incoming pull request webhooks, changed files, and parsed diff hunks."}
          </p>
          <span className="mt-4 inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-signal-400">
            {reviewCount > 0 ? "View reviews" : "Open reviews"}
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </Link>
      </section>
    </div>
  );
}
