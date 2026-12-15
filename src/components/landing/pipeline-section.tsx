import { ArrowDownRight } from "lucide-react";
import { RailBand, SectionLabel } from "@/components/brand/blueprint";
import {
  IndexVisual,
  ReviewVisual,
  VerifyVisual,
} from "./pipeline-visuals";

const steps = [
  {
    index: "01",
    title: "Index your codebase",
    description:
      "Tree-sitter splits TS, JS, and Python into symbol-level chunks. pgvector embeddings and Postgres full-text search land in Neon side by side.",
    visual: <IndexVisual />,
  },
  {
    index: "02",
    title: "Review with full context",
    description:
      "Each changed file pulls callers, types, and definitions through Reciprocal Rank Fusion before the agent returns strict, structured findings.",
    visual: <ReviewVisual />,
  },
  {
    index: "03",
    title: "Verify the patch",
    description:
      "An isolated E2B microVM applies the suggested fix and runs your tests. Failing patches self-correct for up to three attempts.",
    visual: <VerifyVisual />,
  },
];

export function PipelineSection() {
  return (
    <section
      id="pipeline"
      className="relative scroll-mt-24 overflow-x-clip border-t border-paper/12 bg-ink-950 text-paper-50"
    >
      <RailBand position="top" />

      <div className="mx-auto max-w-[1320px] px-4 sm:px-6">
        <div className="relative border-x border-paper/12 px-5 pt-14 pb-16 sm:px-8 sm:pt-16 sm:pb-20 lg:px-12 lg:pt-20 lg:pb-24">

          <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <SectionLabel index="01" className="text-signal-400">
                The pipeline
              </SectionLabel>
              <h2 className="text-display-sm mt-5">
                From pull request
                <br className="hidden sm:block" /> to proven patch.
              </h2>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-300">
                Three deterministic stages. No vibes-based review, no
                unverified suggestions — every finding carries its evidence.
              </p>
            </div>

            <a
              href="#findings"
              className="group inline-flex w-fit items-center gap-2 border border-paper/15 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-300 transition-colors hover:border-signal-400/50 hover:text-paper-50"
            >
              See what it catches
              <ArrowDownRight className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:translate-y-0.5" />
            </a>
          </div>

          <div className="my-12 flex items-center gap-4">
            <span className="h-px flex-1 bg-paper/10" />
            <span className="mono-label border border-paper/15 px-2.5 py-1 text-[9px] text-ink-400">
              How it works
            </span>
            <span className="h-px flex-1 bg-paper/10" />
          </div>

          <div className="grid gap-5 md:grid-cols-3 lg:gap-6">
            {steps.map((step) => (
              <article
                key={step.index}
                className="group relative flex flex-col border border-paper/10 bg-ink-900/80 transition-colors hover:border-paper/20"
              >
                <div className="relative aspect-[4/3] overflow-hidden border-b border-paper/10 bg-ink-850">
                  {step.visual}
                </div>
                <div className="flex flex-1 flex-col p-5 sm:p-6">
                  <div className="flex items-center justify-between gap-3">
                    <span className="mono-label text-[10px] text-signal-400">
                      Step {step.index}
                    </span>
                    <span className="font-mono text-[10px] text-ink-500">
                      {step.index} / 03
                    </span>
                  </div>
                  <h3 className="mt-3 text-xl font-medium tracking-[-0.02em] text-paper-50">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-400">
                    {step.description}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
