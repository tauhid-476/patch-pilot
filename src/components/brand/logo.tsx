import { cn } from "@/lib/utils";

/**
 * PatchPilot mark: a cut-corner verification tile with a square check.
 * Fixed brand colors so it stays recognizable on paper and graphite.
 */
export function BrandMark({
  className,
  ...props
}: React.ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      role="img"
      aria-label="PatchPilot"
      className={cn("size-8 shrink-0", className)}
      {...props}
    >
      <path d="M2.5 2.5H20.5L29.5 11.5V29.5H2.5V2.5Z" fill="var(--signal-400)" />
      <path
        d="M20.5 2.5V11.5H29.5"
        stroke="var(--ink-950)"
        strokeOpacity="0.28"
        strokeWidth="1"
      />
      <path
        d="M8.75 16.75L13.5 21.5L23.25 10.5"
        stroke="var(--ink-950)"
        strokeWidth="3.4"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
    </svg>
  );
}

export function BrandLockup({
  className,
  markClassName,
  wordmarkClassName,
}: {
  className?: string;
  markClassName?: string;
  wordmarkClassName?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <BrandMark aria-hidden="true" className={cn("size-7", markClassName)} />
      <span
        className={cn(
          "font-sans text-[17px] font-semibold tracking-[-0.035em]",
          wordmarkClassName,
        )}
      >
        PatchPilot
      </span>
    </span>
  );
}
