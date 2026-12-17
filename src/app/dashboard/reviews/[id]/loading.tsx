import { Skeleton } from "@/components/ui/skeleton";

export default function ReviewDetailLoading() {
  return (
    <div
      className="space-y-8"
      aria-busy="true"
      aria-label="Loading review details"
    >
      <div className="space-y-4 border-b border-paper/10 pb-6">
        <Skeleton className="h-7 w-32 rounded-none bg-ink-850" />
        <Skeleton className="h-8 w-96 max-w-full rounded-none bg-ink-850" />
        <Skeleton className="h-4 w-64 rounded-none bg-ink-850" />
      </div>

      <div className="grid grid-cols-2 border border-paper/10 bg-ink-900 sm:grid-cols-4 sm:divide-x sm:divide-paper/10">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="space-y-3 border-b border-paper/10 p-5 sm:border-b-0">
            <Skeleton className="h-3 w-20 rounded-none bg-ink-850" />
            <Skeleton className="h-6 w-20 rounded-none bg-ink-850" />
          </div>
        ))}
      </div>

      <div className="space-y-4 border border-paper/10 bg-ink-900 p-6">
        <Skeleton className="h-5 w-44 rounded-none bg-ink-850" />
        <Skeleton className="h-32 w-full rounded-none bg-ink-850" />
      </div>
    </div>
  );
}
