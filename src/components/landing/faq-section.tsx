import Link from "next/link";
import { ArrowRight, Plus } from "lucide-react";
import { CornerMarks, SectionLabel } from "@/components/brand/blueprint";

const faqs = [
  {
    question: "How is PatchPilot different from a standard AI reviewer?",
    answer:
      "It does not stop at a suggestion. Critical and high-severity bugs with a fixable patch are applied inside an isolated E2B microVM and checked against your repository's test suite. You see the exact diff and test output, not just a plausible-sounding comment.",
  },
  {
    question: "What languages does PatchPilot understand?",
    answer:
      "TypeScript, JavaScript, and Python are parsed with web-tree-sitter into function, class, and method chunks. Other text files fall back to sliding-window line chunks, so they can still be retrieved as context.",
  },
  {
    question: "How does the reviewer find relevant code?",
    answer:
      "Changed files trigger a hybrid search across your indexed codebase: pgvector cosine similarity on embeddings plus Postgres full-text ranking, fused with Reciprocal Rank Fusion. That brings in callers, types, and definitions beyond the diff.",
  },
  {
    question: "What happens if the suggested fix fails tests?",
    answer:
      "The repair loop reads stdout and stderr and retries up to three attempts. A passing run is recorded as VERIFIED_PASS with its unified diff and logs; a failed run is captured as VERIFICATION_FAILED. The sandbox is always torn down in a finally block.",
  },
  {
    question: "Where do my keys and repository credentials live?",
    answer:
      "PatchPilot supports bring-your-own keys for the LLM, embeddings, and E2B. Credentials are encrypted at rest, masked in every response, and redacted from prompts, logs, and saved sandbox output.",
  },
  {
    question: "Can I try it without installing the GitHub App?",
    answer:
      "Yes. Demo Mode runs the full review and verification pipeline against a seeded public test repository, using platform fallback keys, so you can inspect the timeline, diff, and logs before connecting anything.",
  },
];

const durationMarks = [
  { left: "8%", top: "18%" },
  { left: "38%", top: "44%" },
  { left: "64%", top: "13%" },
  { left: "16%", top: "72%" },
  { left: "76%", top: "68%" },
  { left: "48%", top: "84%" },
];

function Constellation({ side }: { side: "left" | "right" }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-y-0 hidden w-[24%] overflow-hidden lg:block ${
        side === "left" ? "left-0" : "right-0"
      }`}
    >
      <div
        className={`flex h-full w-full ${
          side === "right" ? "flex-row-reverse" : ""
        }`}
      >
        {durationMarks.map((mark, index) => (
          <div
            key={index}
            className="relative h-full flex-1 border-r border-dashed border-ink/12 last:border-r-0"
          >
            <span
              className="absolute size-1.5 bg-signal-400"
              style={{
                left: `${12 + ((index * 17) % 62)}%`,
                top: mark.top,
              }}
            />
            <span
              className="absolute size-1 bg-signal-500/60"
              style={{
                left: `${20 + ((index * 23) % 55)}%`,
                top: mark.left,
              }}
            />
          </div>
        ))}
      </div>
      <div
        className={`absolute inset-0 ${
          side === "left"
            ? "bg-gradient-to-r from-transparent to-paper-50"
            : "bg-gradient-to-l from-transparent to-paper-50"
        }`}
      />
    </div>
  );
}

export function FaqSection() {
  return (
    <section
      id="faq"
      className="theme-paper relative scroll-mt-24 overflow-hidden bg-paper-50 text-paper-ink"
    >
      <div className="absolute inset-0 bg-dot-paper opacity-40" />
      <Constellation side="left" />
      <Constellation side="right" />

      <div className="relative mx-auto max-w-3xl px-4 py-24 sm:px-6 sm:py-28 lg:py-32">
        <CornerMarks className="text-paper-500" />

        <div className="flex flex-col items-center text-center">
          <SectionLabel index="03" className="text-paper-500">
            Questions
          </SectionLabel>
          <h2 className="text-display-sm mt-5">FAQ</h2>
          <p className="mt-4 max-w-lg text-base leading-relaxed text-paper-500">
            What engineers usually ask before they trust an AI reviewer.
          </p>
        </div>

        <div className="mt-12 border-t border-dashed border-ink/20">
          {faqs.map((faq) => (
            <details
              key={faq.question}
              className="group border-b border-dashed border-ink/20 py-5"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-left text-base font-medium tracking-[-0.01em] text-paper-ink [&::-webkit-details-marker]:hidden">
                {faq.question}
                <Plus className="size-4 shrink-0 text-paper-500 transition-transform duration-200 group-open:rotate-45" />
              </summary>
              <p className="mt-3 max-w-2xl pr-8 text-[15px] leading-relaxed text-paper-500">
                {faq.answer}
              </p>
            </details>
          ))}
        </div>

        <div className="mt-10 flex justify-center">
          <Link
            href="/login"
            className="group inline-flex items-center gap-2 text-sm font-medium text-paper-ink underline decoration-ink/30 underline-offset-[6px] transition-colors hover:decoration-signal-600"
          >
            Can&apos;t find your answer? Start a review
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
