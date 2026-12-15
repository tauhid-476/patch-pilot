"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * Looping motion-graphic video player that respects `prefers-reduced-motion`.
 */
export function LoopVideo({
  src,
  label,
  className,
}: {
  src: string;
  label: string;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncPlayback = () => {
      if (mediaQuery.matches) {
        video.pause();
      } else {
        void video.play().catch(() => {
          // Autoplay can be blocked in restricted contexts; frame 0 remains visible.
        });
      }
    };

    syncPlayback();
    mediaQuery.addEventListener("change", syncPlayback);
    return () => mediaQuery.removeEventListener("change", syncPlayback);
  }, []);

  return (
    <video
      ref={videoRef}
      src={src}
      aria-label={label}
      autoPlay
      loop
      muted
      playsInline
      preload="auto"
      className={cn("h-full w-full object-cover", className)}
    />
  );
}
