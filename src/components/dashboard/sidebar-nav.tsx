"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  FolderGit2,
  GitPullRequest,
  LayoutDashboard,
  Settings,
} from "lucide-react";
import { cn } from "@/lib/utils";

const navItems = [
  {
    label: "Overview",
    href: "/dashboard",
    icon: LayoutDashboard,
    badge: null,
  },
  {
    label: "Repositories",
    href: null,
    icon: FolderGit2,
    badge: "T04",
  },
  {
    label: "Reviews",
    href: null,
    icon: GitPullRequest,
    badge: "T08",
  },
  {
    label: "Settings",
    href: "/dashboard/settings",
    icon: Settings,
    badge: null,
  },
] as const;

export function SidebarNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Dashboard navigation" className="mt-3 space-y-1">
      {navItems.map((item) => {
        const Icon = item.icon;
        const active =
          item.href === "/dashboard"
            ? pathname === "/dashboard"
            : Boolean(item.href && pathname.startsWith(item.href));

        if (item.href) {
          return (
            <Link
              key={item.label}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex items-center justify-between px-3 py-2 text-sm transition-colors",
                active
                  ? "bg-ink-800 font-medium text-paper-50 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:bg-signal-400"
                  : "text-ink-400 hover:bg-ink-850 hover:text-paper-50",
              )}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={cn(
                    "size-4",
                    active ? "text-signal-400" : "text-ink-500",
                  )}
                />
                {item.label}
              </span>
            </Link>
          );
        }

        return (
          <div
            key={item.label}
            aria-disabled="true"
            className="flex cursor-not-allowed items-center justify-between px-3 py-2 text-sm text-ink-500"
          >
            <span className="flex items-center gap-2.5">
              <Icon className="size-4" />
              {item.label}
            </span>
            {item.badge ? (
              <span className="border border-paper/10 px-1.5 py-0.5 font-mono text-[8.5px] uppercase tracking-wider text-ink-500">
                {item.badge}
              </span>
            ) : null}
          </div>
        );
      })}
    </nav>
  );
}
