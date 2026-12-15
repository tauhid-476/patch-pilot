import { LoopVideo } from "@/components/brand/loop-video";

export function IndexVisual() {
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0b0e12]">
      <LoopVideo
        src="/videos/step-01-index.mp4"
        label="Tree-sitter splits code into symbol-level chunks indexed in pgvector and Postgres full-text search"
      />
    </div>
  );
}

export function ReviewVisual() {
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0b0e12]">
      <LoopVideo
        src="/videos/step-02-review.mp4"
        label="Hybrid RAG fuses pgvector cosine similarity and Postgres text rank via Reciprocal Rank Fusion into structured findings"
      />
    </div>
  );
}

export function VerifyVisual() {
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0b0e12]">
      <LoopVideo
        src="/videos/step-03-verify.mp4"
        label="An isolated E2B Firecracker microVM applies the patch, runs tests, self-corrects failures, and confirms VERIFIED_PASS"
      />
    </div>
  );
}
