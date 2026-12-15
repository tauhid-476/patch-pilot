import Link from "next/link";
import {
  Activity,
  FolderGit2,
  GitPullRequest,
  LayoutDashboard,
  Settings,
} from "lucide-react";
import { BrandLockup } from "@/components/brand/logo";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { cn } from "@/lib/utils";

type DashboardUser = {
  id: string;
  name: string;
  email: string;
  image?: string | null;
};

const navItems = [
  {
    label: "Overview",
    href: "/dashboard",
    icon: LayoutDashboard,
    active: true,
    badge: null,
  },
  {
    label: "Repositories",
    href: null,
    icon: FolderGit2,
    active: false,
    badge: "T04",
  },
  {
    label: "Reviews",
    href: null,
    icon: GitPullRequest,
    active: false,
    badge: "T08",
  },
  {
    label: "Settings",
    href: null,
    icon: Settings,
    active: false,
    badge: "T03",
  },
] as const;

function getInitials(name: string, email: string): string {
  const source = name.trim() || email.trim();
  return source
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function DashboardShell({
  user,
  children,
}: {
  user: DashboardUser;
  children: React.ReactNode;
}) {
  const initials = getInitials(user.name, user.email);

  return (
    <div className="flex min-h-dvh flex-1 bg-ink-950 text-paper-50">
      {/* Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col justify-between border-r border-paper/10 bg-ink-900 lg:flex">
        <div>
          <div className="flex h-14 items-center border-b border-paper/10 px-5">
            <Link
              href="/dashboard"
              aria-label="PatchPilot dashboard"
              className="inline-flex items-center"
            >
              <BrandLockup
                markClassName="size-5"
                wordmarkClassName="text-sm"
              />
            </Link>
          </div>

          <div className="px-3 py-5">
            <p className="mono-label px-2 text-[9.5px] text-ink-500">
              [ Workspace ]
            </p>
            <nav aria-label="Dashboard navigation" className="mt-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                if (item.href) {
                  return (
                    <Link
                      key={item.label}
                      href={item.href}
                      className={cn(
                        "relative flex items-center justify-between px-3 py-2 text-sm transition-colors",
                        item.active
                          ? "bg-ink-800 font-medium text-paper-50 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:bg-signal-400"
                          : "text-ink-400 hover:bg-ink-850 hover:text-paper-50",
                      )}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="size-4 text-signal-400" />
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

            <div className="mt-6 border-t border-paper/10 pt-5">
              <Link
                href="/health"
                className="flex items-center gap-2.5 px-3 py-2 text-xs text-ink-400 transition-colors hover:bg-ink-850 hover:text-paper-50"
              >
                <Activity className="size-3.5 text-signal-400" />
                System health
              </Link>
            </div>
          </div>
        </div>

        <div className="space-y-3 border-t border-paper/10 p-4">
          <div className="flex items-center gap-3">
            <div className="flex size-8 shrink-0 items-center justify-center border border-signal-400/40 bg-signal-400/10 font-mono text-xs font-semibold text-signal-400">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-paper-50">
                {user.name}
              </p>
              <p className="truncate font-mono text-[10px] text-ink-400">
                {user.email}
              </p>
            </div>
          </div>
          <SignOutButton />
        </div>
      </aside>

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between gap-4 border-b border-paper/10 bg-ink-950 px-5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="inline-flex items-center lg:hidden"
              aria-label="PatchPilot dashboard"
            >
              <BrandLockup markClassName="size-5" wordmarkClassName="text-sm" />
            </Link>
            <span className="hidden font-mono text-xs uppercase tracking-[0.14em] text-ink-400 sm:inline">
              PatchPilot / Dashboard
            </span>
          </div>

          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-2 border border-paper/12 bg-ink-900 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-signal-400">
              <span className="size-1.5 rounded-full bg-signal-400" />
              Session active
            </span>
            <div className="w-28 lg:hidden">
              <SignOutButton />
            </div>
          </div>
        </header>

        <main className="flex-1 px-5 py-7 sm:px-6 sm:py-8">{children}</main>
      </div>
    </div>
  );
}
