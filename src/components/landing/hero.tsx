import Link from "next/link";
import { ArrowRight, GitPullRequest } from "lucide-react";
import { CornerMarks, SectionLabel } from "@/components/brand/blueprint";
import { cn } from "@/lib/utils";

const tickerItems = [
  "AST-aware chunking",
  "Hybrid RAG · pgvector + full-text",
  "E2B Firecracker microVM",
  "Self-correction loop",
  "GitHub PR comments",
  "BYOK credentials",
];

type DiffKind = "add" | "del" | "context";

function DiffRow({
  n,
  sign,
  kind = "context",
  children,
}: {
  n: number;
  sign: string;
  kind?: DiffKind;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[2rem_1.1rem_1fr] items-start px-3 py-0.5 font-mono text-[10.5px] leading-5 sm:px-4 sm:text-[11px]",
        kind === "add" && "bg-signal-400/30 text-ink-950",
        kind === "del" && "bg-coral/15 text-ink-950",
        kind === "context" && "text-paper-500",
      )}
    >
      <span className="select-none text-[9.5px] text-paper-400">{n}</span>
      <span
        className={cn(
          "select-none font-semibold",
          kind === "add" && "text-signal-600",
          kind === "del" && "text-[#b63d30]",
        )}
      >
        {sign}
      </span>
      <code className="whitespace-pre-wrap break-words">{children}</code>
    </div>
  );
}

function HeroArtifact() {
  return (
    <div className="relative w-full max-w-[500px] pb-16">
      {/* Reticle backdrop */}
      <svg
        aria-hidden="true"
        viewBox="0 0 520 520"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[118%] w-[118%] -translate-x-1/2 -translate-y-1/2 text-ink-500/35"
      >
        <circle
          cx="260"
          cy="260"
          r="212"
          fill="none"
          stroke="currentColor"
          strokeDasharray="2 8"
        />
        <circle
          cx="260"
          cy="260"
          r="156"
          fill="none"
          stroke="currentColor"
          strokeDasharray="1 9"
        />
        <path
          d="M260 4V516M4 260H516"
          stroke="currentColor"
          strokeDasharray="4 10"
        />
        <path
          d="M148 148L372 372M372 148L148 372"
          stroke="currentColor"
          strokeOpacity="0.5"
        />
        <rect
          x="248"
          y="248"
          width="24"
          height="24"
          fill="var(--paper-50)"
          stroke="currentColor"
        />
        <circle cx="260" cy="260" r="3" fill="var(--signal-500)" />
      </svg>

      <div className="relative ml-auto mr-auto w-[92%] sm:w-full">
        <div
          aria-hidden="true"
          className="absolute inset-0 translate-x-3 translate-y-3 border border-ink/15 bg-paper-200"
        />
        <article className="relative border border-ink/20 bg-paper-50">
          <header className="flex items-center justify-between gap-3 border-b border-ink/12 px-3 py-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2 font-mono text-[10.5px] text-paper-500">
            <GitPullRequest className="size-3.5 shrink-0 text-paper-ink" />
            <span className="truncate text-paper-ink">acme/checkout-api</span>
            <span className="text-paper-400">#482</span>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 border border-ink/15 bg-paper-50 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-paper-500">
            <span className="size-1.5 rounded-full bg-signal-600" />
            Live review
          </span>
        </header>

        <div className="flex items-center justify-between border-b border-ink/12 bg-paper-100/70 px-3 py-1.5 font-mono text-[10px] text-paper-500 sm:px-4">
          <span>
            src/auth/session.ts <span className="text-paper-400">· 14–19</span>
          </span>
          <span className="hidden items-center gap-1.5 sm:inline-flex">
            <span className="size-1.5 bg-signal-600" />
            +2 −2
          </span>
        </div>

        <div className="divide-y divide-ink/8">
          <DiffRow n={14} sign=" ">
            export async function guard(req: Request) {"{"}
          </DiffRow>
          <DiffRow n={15} sign="−" kind="del">
            const token = req.headers.get(&quot;x-session&quot;);
          </DiffRow>
          <DiffRow n={16} sign="−" kind="del">
            if (!token) return next();
          </DiffRow>
          <DiffRow n={17} sign="+" kind="add">
            const session = await verifySession(req);
          </DiffRow>
          <DiffRow n={18} sign="+" kind="add">
            if (!session) return unauthorized();
          </DiffRow>
          <DiffRow n={19} sign=" " kind="context">
            return next(); {"}"}
          </DiffRow>
        </div>

        <footer className="flex items-center gap-2 border-t border-ink/12 px-3 py-3 sm:px-4">
          <span className="mono-label border border-coral/40 bg-coral/10 px-1.5 py-1 text-[8.5px] text-[#a5352a]">
            Critical
          </span>
          <span className="truncate font-mono text-[10px] text-paper-500">
            Guard clause accepts unsigned sessions
          </span>
        </footer>
        </article>
      </div>

      {/* Sandbox terminal overlaps the artifact bottom-right */}
      <div className="absolute bottom-0 right-0 w-[min(280px,86%)] border border-ink/25 bg-ink-950 p-3 text-paper-50 shadow-[5px_5px_0_rgb(27_30_33_/_0.12)] sm:right-[-14px]">
        <div className="flex items-center justify-between border-b border-paper/10 pb-2">
          <span className="mono-label text-[9px] text-ink-300">
            E2B sandbox
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-signal-400">
            <span className="size-1.5 animate-pp-pulse rounded-full bg-signal-400" />
            Running
          </span>
        </div>
        <div className="mt-2.5 space-y-1 font-mono text-[10px] leading-[1.4] text-ink-300">
          <p>
            <span className="text-ink-500">$</span> apply patch &amp;&amp; pnpm
            test
          </p>
          <p className="text-signal-400">✓ 14 passed</p>
          <p className="text-coral">✕ 1 failed</p>
          <p className="text-ink-400">↻ repair attempt 02 / 03</p>
          <p className="text-signal-400">✓ 15 passed · 0 failed</p>
        </div>
        <div className="relative mt-3 overflow-hidden border border-signal-400/30 bg-signal-400/10 px-2 py-1.5">
          <span className="mono-label text-[9px] font-semibold text-signal-400">
            Verified pass
          </span>
          <span className="absolute inset-x-0 top-0 h-px animate-pp-scan bg-signal-400/70" />
        </div>
      </div>
    </div>
  );
}

export function Hero() {
  return (
    <section className="theme-paper relative overflow-hidden bg-paper-50 text-paper-ink">
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6">
        <div className="relative border-x border-ink/10">
          <CornerMarks className="text-paper-500" />

          <div className="grid lg:grid-cols-[1.1fr_0.9fr]">
            {/* Copy */}
            <div className="relative z-10 flex flex-col justify-center px-1 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24 xl:px-12">
              <div className="animate-pp-rise">
                <SectionLabel className="text-paper-500">
                  AI code review · verified fixes
                </SectionLabel>
              </div>

              <h1
                className="text-display mt-6 animate-pp-rise text-paper-ink [animation-delay:80ms]"
              >
                Catch the bug.
                <br />
                <span className="relative inline-block">
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-[-0.03em] bottom-[0.1em] h-[0.26em] bg-signal-400"
                  />
                  <span className="relative">Prove the fix.</span>
                </span>
              </h1>

              <p className="mt-7 max-w-xl animate-pp-rise text-base leading-relaxed text-paper-500 [animation-delay:160ms] sm:text-lg">
                PatchPilot indexes your codebase, reviews every pull request,
                and verifies each suggested fix inside an isolated sandbox —
                before anyone has to trust it.
              </p>

              <div className="mt-9 flex animate-pp-rise items-center -space-x-[5px] [animation-delay:240ms]">
                <a
                  href="#pipeline"
                  className="btn-hex inline-flex h-11 items-center gap-2 bg-ink-850 px-5 text-sm font-medium text-paper-50 transition-colors hover:bg-ink-800 sm:px-7"
                >
                  See how it works
                </a>
                <Link
                  href="/login"
                  className="btn-chevron-right group inline-flex h-11 items-center gap-2 bg-signal-400 pl-6 pr-5 text-sm font-semibold text-ink-950 transition-colors hover:bg-signal-500 sm:pl-7 sm:pr-6"
                >
                  Start reviewing
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </div>

              <div className="mt-10 flex animate-pp-rise flex-wrap items-center gap-x-5 gap-y-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-paper-500 [animation-delay:320ms]">
                <span className="inline-flex items-center gap-2">
                  <span className="size-1 bg-signal-600" />
                  TypeScript · JS · Python
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="size-1 bg-signal-600" />
                  GitHub App
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="size-1 bg-signal-600" />
                  Bring your own keys
                </span>
                <Link
                  href="/dashboard/reviews"
                  className="inline-flex items-center gap-1.5 text-paper-ink underline decoration-signal-500 underline-offset-4 transition-colors hover:text-signal-600"
                >
                  Try 1-Click Demo
                  <ArrowRight className="size-3" />
                </Link>
              </div>
            </div>

            {/* Artifact */}
            <div className="relative flex items-center justify-center overflow-hidden px-4 py-14 sm:px-8 lg:px-8 lg:py-16 xl:px-10">
              <HeroArtifact />
            </div>
          </div>

          {/* Ticker */}
          <div className="relative overflow-hidden border-t border-ink/10 bg-paper-50/75 py-3.5">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 z-10 w-16 bg-gradient-to-r from-paper-50 to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 bg-gradient-to-l from-paper-50 to-transparent"
            />
            <div className="flex w-max animate-pp-marquee">
              {[0, 1].map((group) => (
                <div
                  key={group}
                  aria-hidden={group === 1}
                  className="flex shrink-0 items-center"
                >
                  {tickerItems.map((item) => (
                    <span
                      key={`${group}-${item}`}
                      className="mono-label flex shrink-0 items-center gap-6 pr-6 text-paper-500"
                    >
                      {item}
                      <span className="text-signal-600">+</span>
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
