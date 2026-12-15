import { cn } from "@/lib/utils";

/** Mono bracket label: `[ 01 — THE PIPELINE ]`. */
export function SectionLabel({
  index,
  children,
  className,
  markerClassName,
}: {
  index?: string;
  children: React.ReactNode;
  className?: string;
  markerClassName?: string;
}) {
  return (
    <p className={cn("mono-label inline-flex items-center gap-2.5", className)}>
      <span
        aria-hidden="true"
        className={cn("inline-block size-1.5 shrink-0 bg-signal-400", markerClassName)}
      />
      <span>
        [ {index ? `${index} — ` : ""}
        {children} ]
      </span>
    </p>
  );
}

/** Registration plus marks at the corners or selected horizontal edge of a framed block. */
export function CornerMarks({
  className,
  edges = "all",
}: {
  className?: string;
  edges?: "all" | "top" | "bottom";
}) {
  const positions = [
    ...(edges === "all" || edges === "top"
      ? [
          "left-0 top-0 -translate-x-1/2 -translate-y-1/2",
          "right-0 top-0 translate-x-1/2 -translate-y-1/2",
        ]
      : []),
    ...(edges === "all" || edges === "bottom"
      ? [
          "bottom-0 left-0 -translate-x-1/2 translate-y-1/2",
          "bottom-0 right-0 translate-x-1/2 translate-y-1/2",
        ]
      : []),
  ];

  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 z-10 text-current",
        className,
      )}
    >
      {positions.map((position) => (
        <svg
          key={position}
          viewBox="0 0 9 9"
          className={cn("absolute size-2.5 opacity-65", position)}
        >
          <path d="M4.5 0V9M0 4.5H9" stroke="currentColor" strokeWidth="1" />
        </svg>
      ))}
    </span>
  );
}

/** Full-bleed horizontal architectural band with aligned vertical rails and `+` intersection marks. */
export function RailBand({
  position = "top",
  className,
}: {
  position?: "top" | "bottom";
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        position === "top" ? "border-b" : "border-t",
        "border-paper/12",
        className,
      )}
    >
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6">
        <div className="relative h-12 border-x border-paper/12 sm:h-14">
          <CornerMarks className="text-signal-400/75" />
        </div>
      </div>
    </div>
  );
}

export function GitHubIcon({
  className,
  ...props
}: React.ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      {...props}
    >
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}
