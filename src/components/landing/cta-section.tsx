import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { RailBand, SectionLabel } from "@/components/brand/blueprint";
import { LoopVideo } from "@/components/brand/loop-video";

function CtaGraph() {
  return (
    <div className="relative mx-auto aspect-[5/4] w-full max-w-[560px] overflow-hidden bg-[#090b0d]">
      <LoopVideo
        src="/videos/cta-proof.mp4"
        label="Diff skeleton nodes converge into a verified PatchPilot PR comment and developer reply"
      />
    </div>
  );
}

export function CtaSection() {
  return (
    <section className="relative overflow-x-clip border-t border-b border-paper/12 bg-ink-950 text-paper-50">
      <RailBand position="top" />

      <div className="mx-auto max-w-[1320px] px-4 sm:px-6">
        <div className="relative border-x border-paper/12 px-5 py-16 sm:px-8 sm:py-20 lg:px-12 lg:py-24">

          <div className="grid items-center gap-14 lg:grid-cols-[1.02fr_0.98fr]">
            <div>
              <SectionLabel index="04" className="text-signal-400">
                Next
              </SectionLabel>
              <h2 className="mt-5 max-w-[12ch] text-[clamp(2.6rem,5vw,4.4rem)] font-semibold leading-[0.96] tracking-[-0.05em] text-signal-300">
                Ship the fix you can prove.
              </h2>
              <p className="mt-6 max-w-md text-base leading-relaxed text-ink-300">
                Connect a repository, open a pull request, and watch the review
                resolve into a verified patch with its test logs attached.
              </p>

              <div className="mt-9 flex items-center -space-x-[5px]">
                <a
                  href="#pipeline"
                  className="btn-hex inline-flex h-11 items-center gap-2 bg-ink-800 px-5 text-sm font-medium text-paper-50 transition-colors hover:bg-ink-700 sm:px-7"
                >
                  Explore the pipeline
                </a>
                <Link
                  href="/login"
                  className="btn-chevron-right group inline-flex h-11 items-center gap-2 bg-signal-400 pl-6 pr-5 text-sm font-semibold text-ink-950 transition-colors hover:bg-signal-500 sm:pl-7 sm:pr-6"
                >
                  Start reviewing
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </div>

              <p className="mono-label mt-8 text-[9px] text-ink-500">
                GitHub App · BYOK keys ·{" "}
                <Link
                  href="/dashboard/reviews"
                  className="text-signal-400 underline decoration-signal-400/50 underline-offset-4 transition-colors hover:text-signal-300"
                >
                  Try 1-Click Demo
                </Link>
              </p>
            </div>

            <CtaGraph />
          </div>
        </div>
      </div>

      <RailBand position="bottom" />
    </section>
  );
}
