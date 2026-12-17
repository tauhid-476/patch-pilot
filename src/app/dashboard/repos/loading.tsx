import { Skeleton } from "@/components/ui/skeleton";

export default function ReposLoading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading repositories">
      <div className="flex flex-col gap-4 border-b border-paper/10 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-3">
          <Skeleton className="h-3.5 w-28 rounded-none bg-ink-850" />
          <Skeleton className="h-8 w-52 rounded-none bg-ink-850" />
          <Skeleton className="h-4 w-80 max-w-full rounded-none bg-ink-850" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-28 rounded-none bg-ink-850" />
          <Skeleton className="h-9 w-36 rounded-none bg-ink-850" />
        </div>
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-44 rounded-none bg-ink-850" />
          <Skeleton className="h-4 w-24 rounded-none bg-ink-850" />
        </div>
        <div className="overflow-hidden rounded-lg border border-paper/10 bg-ink-900">
          <div className="border-b border-paper/10 bg-ink-950/60 px-4 py-3">
            <Skeleton className="h-4 w-full rounded-none bg-ink-850" />
          </div>
          {Array.from({ length: 3 }).map((_, index) => (
            <div
              key={index}
              className="flex items-center justify-between gap-4 border-b border-paper/10 px-4 py-3.5 last:border-b-0"
            >
              <Skeleton className="h-4 w-48 rounded-none bg-ink-850" />
              <Skeleton className="h-4 w-20 rounded-none bg-ink-850" />
              <Skeleton className="h-5 w-24 rounded-none bg-ink-850" />
              <Skeleton className="h-4 w-16 rounded-none bg-ink-850" />
              <Skeleton className="h-7 w-36 rounded-none bg-ink-850" />
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-4 border border-paper/10 bg-ink-900 p-6">
        <Skeleton className="h-4 w-32 rounded-none bg-ink-850" />
        <Skeleton className="h-10 w-full rounded-none bg-ink-850" />
      </div>
    </div>
  );
}
