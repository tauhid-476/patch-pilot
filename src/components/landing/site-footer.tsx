import Link from "next/link";
import { BrandMark } from "@/components/brand/logo";
import { GitHubIcon } from "@/components/brand/blueprint";

const columns: {
  title: string;
  links: {
    label: string;
    href: string;
    external?: boolean;
  }[];
}[] = [
  {
    title: "Product",
    links: [
      { label: "How it works", href: "#pipeline" },
      { label: "Findings", href: "#findings" },
      { label: "FAQ", href: "#faq" },
      { label: "Sign in", href: "/login" },
    ],
  },
  {
    title: "Platform",
    links: [
      { label: "AST chunking", href: "#pipeline" },
      { label: "Hybrid RAG", href: "#pipeline" },
      { label: "E2B sandbox", href: "#pipeline" },
      { label: "PR comments", href: "#findings" },
    ],
  },
  {
    title: "System",
    links: [
      { label: "Health page", href: "/health" },
      { label: "API health", href: "/api/health", external: true },
      {
        label: "GitHub",
        href: "https://github.com/tauhid-476/patch-pilot",
        external: true,
      },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="theme-paper relative overflow-hidden bg-paper-50 text-paper-ink">
      <div className="bg-dot-paper">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6">
          <div className="relative border-x border-ink/10">
            <div className="grid gap-10 px-1 py-14 sm:px-6 lg:grid-cols-[1.2fr_0.75fr_0.75fr_0.75fr] lg:gap-0 lg:px-0 lg:py-0">
              <div className="lg:border-r lg:border-ink/10 lg:px-8 lg:py-14">
                <div className="flex items-center gap-4">
                  <div className="flex size-20 shrink-0 items-center justify-center border border-ink/15 bg-hatch-paper p-3">
                    <div className="flex size-full items-center justify-center border border-ink/10 bg-paper-50">
                      <BrandMark aria-hidden="true" className="size-10" />
                    </div>
                  </div>
                  <div>
                    <div className="text-2xl font-semibold tracking-[-0.04em]">
                      PatchPilot
                    </div>
                    <p className="mt-1 font-mono text-[10px] uppercase leading-relaxed tracking-[0.12em] text-paper-500">
                      Catch the bug.
                      <br />
                      Prove the fix.
                    </p>
                  </div>
                </div>

                <Link
                  href="/health"
                  className="mt-8 inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-paper-500 transition-colors hover:text-paper-ink"
                >
                  <span className="size-1.5 animate-pp-pulse rounded-full bg-signal-600" />
                  View system status
                </Link>
              </div>

              {columns.map((column) => (
                <div
                  key={column.title}
                  className="lg:border-r lg:border-ink/10 lg:px-6 lg:py-14 lg:last:border-r-0"
                >
                  <h3 className="mono-label text-[10px] text-paper-500">
                    {column.title}
                  </h3>
                  <ul className="mt-5 space-y-3">
                    {column.links.map((link) => (
                      <li key={link.label}>
                        {link.external ? (
                          <a
                            href={link.href}
                            {...(link.href.startsWith("http")
                              ? { target: "_blank", rel: "noreferrer" }
                              : {})}
                            className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-paper-ink transition-colors hover:text-signal-600"
                          >
                            {link.label}
                            {link.label === "GitHub" ? (
                              <GitHubIcon className="size-3" />
                            ) : null}
                          </a>
                        ) : (
                          <Link
                            href={link.href}
                            className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-paper-ink transition-colors hover:text-signal-600"
                          >
                            {link.label}
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-3 border-t border-ink/10 px-1 py-5 font-mono text-[10px] uppercase tracking-[0.12em] text-paper-500 sm:flex-row sm:items-center sm:justify-between sm:px-8">
              <span>© 2026 PatchPilot</span>
              <span className="inline-flex items-center gap-2">
                <span className="size-1.5 bg-signal-600" />
                Built for verified code
              </span>
              <span className="hidden lg:inline">ESS-01 / DESIGN SYSTEM V1</span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
