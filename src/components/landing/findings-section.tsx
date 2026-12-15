import Link from "next/link";
import { ArrowRight, CheckCircle2, FileCode2 } from "lucide-react";
import {
  CornerMarks,
  RailBand,
  SectionLabel,
} from "@/components/brand/blueprint";
import { cn } from "@/lib/utils";

type FindingKind = "add" | "del";

type SkeletonRow = {
  line: string;
  sign: string;
  kind: FindingKind;
  width: string;
};

type Finding = {
  repo: string;
  pr: string;
  severity: "critical" | "high" | "medium";
  file: string;
  category: string;
  language: string;
  summary: string;
  diff: SkeletonRow[];
  attempts: string;
  duration: string;
};

const severityStyles: Record<Finding["severity"], string> = {
  critical: "border-coral/45 bg-coral/10 text-coral",
  high: "border-coral/45 bg-coral/10 text-coral",
  medium: "border-amber/45 bg-amber/10 text-amber",
};

const findings: Finding[] = [
  {
    repo: "acme/checkout-api",
    pr: "#482",
    severity: "critical",
    file: "src/auth/session.ts",
    category: "Bug",
    language: "TypeScript",
    summary: "Guard clause lets unsigned sessions pass through.",
    diff: [
      { line: "15", sign: "−", kind: "del", width: "w-[68%]" },
      { line: "16", sign: "+", kind: "add", width: "w-[82%]" },
      { line: "17", sign: "+", kind: "add", width: "w-[54%]" },
    ],
    attempts: "3 attempts",
    duration: "1.8s",
  },
  {
    repo: "northstar/etl",
    pr: "#127",
    severity: "high",
    file: "jobs/export.py",
    category: "Security",
    language: "Python",
    summary: "Request input reaches raw SQL query unescaped.",
    diff: [
      { line: "41", sign: "−", kind: "del", width: "w-[58%]" },
      { line: "42", sign: "+", kind: "add", width: "w-[84%]" },
      { line: "43", sign: "+", kind: "add", width: "w-[48%]" },
    ],
    attempts: "2 attempts",
    duration: "2.4s",
  },
  {
    repo: "drift/ui",
    pr: "#63",
    severity: "medium",
    file: "lib/query-loop.tsx",
    category: "Performance",
    language: "TypeScript",
    summary: "Sequential awaits block initial list rendering.",
    diff: [
      { line: "22", sign: "−", kind: "del", width: "w-[74%]" },
      { line: "23", sign: "+", kind: "add", width: "w-[86%]" },
      { line: "24", sign: "+", kind: "add", width: "w-[50%]" },
    ],
    attempts: "1 attempt",
    duration: "2.1s",
  },
];

function FindingSkeletonRow({ line, sign, kind, width }: SkeletonRow) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 px-4 py-1.5 font-mono text-[10px]",
        kind === "add" && "bg-signal-400/10",
        kind === "del" && "bg-coral/10",
      )}
    >
      <span className="w-4 shrink-0 select-none text-ink-500">{line}</span>
      <span
        className={cn(
          "w-3 shrink-0 select-none font-semibold",
          kind === "add" ? "text-signal-400" : "text-coral",
        )}
      >
        {sign}
      </span>
      <div className="flex-1">
        <div
          className={cn(
            "h-2.5 rounded-[1px]",
            width,
            kind === "add" ? "bg-signal-400/38" : "bg-coral/38",
          )}
        />
      </div>
    </div>
  );
}

export function FindingsSection() {
  return (
    <section
      id="findings"
      className="relative scroll-mt-24 overflow-x-clip border-t border-b border-paper/12 bg-ink-950 text-paper-50"
    >
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6">
        <div className="relative border-x border-paper/12 px-5 pt-16 pb-14 sm:px-8 sm:pt-20 sm:pb-16 lg:px-12 lg:pt-24 lg:pb-20">
          <CornerMarks edges="top" className="text-signal-400/75" />

          <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
            <SectionLabel index="02" className="text-signal-400">
              Signal, not noise
            </SectionLabel>
            <h2 className="text-display-sm mt-5 text-signal-400">
              Catch them all.
            </h2>
            <p className="mt-5 max-w-2xl text-base leading-relaxed text-ink-300">
              From style drift to multi-file logic bugs. PatchPilot filters
              nitpicks and only surfaces findings it can explain and prove.
            </p>
            <span className="mono-label mt-8 border border-paper/15 bg-ink-950/60 px-3 py-1.5 text-[9px] text-ink-400">
              Three bugs that should never hit main
            </span>
          </div>

          <div className="mt-12 grid gap-5 lg:grid-cols-3">
            {findings.map((finding) => (
              <article
                key={`${finding.repo}-${finding.pr}`}
                className="group flex flex-col border border-paper/10 bg-ink-900/55 transition-colors hover:border-paper/20"
              >
                <div className="flex items-center justify-between gap-3 border-b border-paper/10 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2 font-mono text-[10.5px] text-ink-400">
                    <span className="truncate text-paper-50">
                      {finding.repo}
                    </span>
                    <span className="shrink-0 text-ink-500">
                      {finding.pr}
                    </span>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 border px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-[0.12em]",
                      severityStyles[finding.severity],
                    )}
                  >
                    {finding.severity}
                  </span>
                </div>

                <div className="flex items-center gap-2 border-b border-paper/10 bg-ink-950/60 px-4 py-2 font-mono text-[10px] text-ink-400">
                  <FileCode2 className="size-3.5 shrink-0 text-ink-500" />
                  <span className="truncate">{finding.file}</span>
                </div>

                <div className="divide-y divide-paper/5 border-b border-paper/10 py-1.5">
                  {finding.diff.map((row) => (
                    <FindingSkeletonRow key={row.line} {...row} />
                  ))}
                </div>

                <div className="flex flex-1 flex-col gap-2 px-4 py-4">
                  <div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-500">
                    <span className="text-ink-300">{finding.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{finding.language}</span>
                  </div>
                  <h3 className="text-[15px] font-medium leading-snug tracking-[-0.015em] text-paper-50">
                    {finding.summary}
                  </h3>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-paper/10 bg-ink-950/60 px-4 py-2.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[9px] font-semibold uppercase tracking-[0.12em] text-signal-400">
                    <CheckCircle2 className="size-3.5" />
                    Verified pass
                  </span>
                  <span className="font-mono text-[9px] uppercase tracking-wider text-ink-500">
                    {finding.attempts} · {finding.duration}
                  </span>
                </div>
              </article>
            ))}
          </div>

          <div className="mt-12 flex justify-center">
            <Link
              href="/login"
              className="btn-hex group inline-flex h-11 items-center gap-2 bg-signal-400 px-7 text-sm font-semibold text-ink-950 transition-colors hover:bg-signal-500"
            >
              Try it on your repo
              <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </div>
      </div>

      <RailBand position="bottom" />
    </section>
  );
}
