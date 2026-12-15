"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { BrandLockup } from "@/components/brand/logo";
import { CornerMarks } from "@/components/brand/blueprint";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "#pipeline", label: "Pipeline" },
  { href: "#findings", label: "Findings" },
  { href: "#faq", label: "FAQ" },
];

/**
 * Scroll-reactive header: flush to the top and sides at rest, then detaches
 * into a framed floating bar that remains pinned across the scroll.
 */
export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 20);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <>
      <div
        aria-hidden="true"
        className="theme-paper h-14 shrink-0 bg-paper-50"
      />
      <header
        className={cn(
          "theme-paper pointer-events-none fixed inset-x-0 top-0 z-50 text-paper-ink transition-[padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
          scrolled ? "pt-3" : "pt-0",
        )}
      >
        <div
          className={cn(
            "mx-auto transition-[max-width,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
            scrolled ? "max-w-[1320px] px-4 sm:px-6" : "max-w-[100vw] px-0",
          )}
        >
          <div
            className={cn(
              "pointer-events-auto relative transition-[background-color,border-color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
              scrolled
                ? "border border-ink/20 bg-paper-50/95 backdrop-blur-md"
                : "border-b border-ink/15 bg-paper-50",
            )}
          >
            <CornerMarks
              className={cn(
                "text-paper-500 transition-opacity duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
                scrolled ? "opacity-100" : "opacity-0",
              )}
            />

            <div
              className={cn(
                "mx-auto flex h-14 max-w-[1320px] items-center justify-between transition-[padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
                scrolled ? "px-4 sm:px-6" : "px-5 sm:px-10",
              )}
            >
              <Link
                href="/"
                aria-label="PatchPilot home"
                className="inline-flex items-center"
              >
                <BrandLockup
                  markClassName="size-6"
                  wordmarkClassName="text-base"
                />
              </Link>

              <nav
                aria-label="Primary"
                className="hidden items-center gap-7 md:flex"
              >
                {navItems.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    className="mono-label text-paper-500 transition-colors hover:text-paper-ink"
                  >
                    {item.label}
                  </a>
                ))}
              </nav>

              <div className="flex items-center gap-4">
                <Link
                  href="/login"
                  className="mono-label hidden text-paper-500 transition-colors hover:text-paper-ink sm:inline"
                >
                  Sign in
                </Link>
                <Link
                  href="/login"
                  className="btn-hex group inline-flex h-9 items-center gap-2 bg-ink-950 px-5 text-sm font-medium text-paper-50 transition-colors hover:bg-ink-800"
                >
                  Start reviewing
                  <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </header>
    </>
  );
}
