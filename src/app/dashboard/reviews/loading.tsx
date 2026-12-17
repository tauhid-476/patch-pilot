import { Skeleton } from "@/components/ui/skeleton";

export default function ReviewsLoading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading reviews">
      <div className="flex flex-col gap-4 border-b border-paper/10 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-3">
          <Skeleton className="h-3.5 w-24 rounded-none bg-ink-850" />
          <Skeleton className="h-8 w-56 rounded-none bg-ink-850" />
          <Skeleton className="h-4 w-80 max-w-full rounded-none bg-ink-850" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-8 w-36 rounded-none bg-ink-850" />
          <Skeleton className="h-8 w-24 rounded-none bg-ink-850" />
        </div>
      </div>

      <div className="grid grid-cols-2 border border-paper/10 bg-ink-900 sm:grid-cols-4 sm:divide-x sm:divide-paper/10">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="space-y-3 border-b border-paper/10 p-5 sm:border-b-0">
            <Skeleton className="h-3 w-20 rounded-none bg-ink-850" />
            <Skeleton className="h-7 w-12 rounded-none bg-ink-850" />
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-lg border border-paper/10 bg-ink-900">
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
            className="flex flex-col gap-3 border-b border-paper/10 px-4 py-4 last:border-b-0 lg:flex-row lg:items-center lg:justify-between"
          >
            <div className="space-y-2">
              <Skeleton className="h-5 w-72 max-w-full rounded-none bg-ink-850" />
              <Skeleton className="h-3.5 w-52 rounded-none bg-ink-850" />
            </div>
            <Skeleton className="h-6 w-28 rounded-none bg-ink-850" />
          </div>
        ))}
      </div>
    </div>
  );
}
