import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-label="Loading settings">
      <div className="space-y-3 border-b border-paper/10 pb-6">
        <Skeleton className="h-3.5 w-20 rounded-none bg-ink-850" />
        <Skeleton className="h-8 w-36 rounded-none bg-ink-850" />
        <Skeleton className="h-4 w-96 max-w-full rounded-none bg-ink-850" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton
              key={index}
              className="h-14 w-full rounded-lg bg-ink-900"
            />
          ))}
        </div>

        <div className="space-y-5">
          {Array.from({ length: 3 }).map((_, index) => (
            <div
              key={index}
              className="space-y-4 border border-paper/10 bg-ink-900 p-6"
            >
              <Skeleton className="h-5 w-48 rounded-none bg-ink-850" />
              <Skeleton className="h-9 w-full rounded-none bg-ink-850" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
