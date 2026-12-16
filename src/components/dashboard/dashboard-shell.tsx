"use client";

import Link from "next/link";
import { BrandLockup, BrandMark } from "@/components/brand/logo";
import { SidebarNav } from "@/components/dashboard/sidebar-nav";
import { SignOutButton } from "@/components/dashboard/sign-out-button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar";

type DashboardUser = {
  id: string;
  name: string;
  email: string;
  image?: string | null;
};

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
  defaultSidebarOpen = true,
  children,
}: {
  user: DashboardUser;
  defaultSidebarOpen?: boolean;
  children: React.ReactNode;
}) {
  const initials = getInitials(user.name, user.email);

  return (
    <SidebarProvider
      defaultOpen={defaultSidebarOpen}
      className="min-h-dvh bg-ink-950 text-paper-50"
    >
      <Sidebar collapsible="icon" className="border-paper/10 bg-ink-900">
        <SidebarHeader className="h-14 justify-center border-b border-paper/10 px-4 py-0 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:px-0">
          <Link
            href="/dashboard"
            aria-label="PatchPilot dashboard"
            className="inline-flex items-center group-data-[collapsible=icon]:justify-center"
          >
            <BrandMark
              aria-hidden="true"
              className="hidden size-5 group-data-[collapsible=icon]:block"
            />
            <BrandLockup
              className="group-data-[collapsible=icon]:hidden"
              markClassName="size-5"
              wordmarkClassName="text-sm"
            />
          </Link>
        </SidebarHeader>

        <SidebarContent>
          <SidebarNav />
        </SidebarContent>

        <SidebarFooter className="gap-3 border-t border-paper/10 p-3 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:p-2">
          <div className="flex items-center gap-3 group-data-[collapsible=icon]:justify-center">
            <div
              title={`${user.name} (${user.email})`}
              className="flex size-8 shrink-0 items-center justify-center border border-signal-400/40 bg-signal-400/10 font-mono text-xs font-semibold text-signal-400"
            >
              {initials}
            </div>
            <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
              <p className="truncate text-xs font-medium text-paper-50">
                {user.name}
              </p>
              <p className="truncate font-mono text-[10px] text-ink-400">
                {user.email}
              </p>
            </div>
          </div>
          <SignOutButton collapseInIconSidebar />
        </SidebarFooter>

        <SidebarRail />
      </Sidebar>

      <SidebarInset className="min-w-0 bg-ink-950 md:h-dvh md:overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-paper/10 bg-ink-950 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <SidebarTrigger className="rounded-none border border-paper/10 text-ink-300 hover:bg-ink-850 hover:text-paper-50" />
            <Link
              href="/dashboard"
              className="inline-flex items-center md:hidden"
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
            <div className="w-28 md:hidden">
              <SignOutButton />
            </div>
          </div>
        </header>

        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-7 sm:px-6 sm:py-8">
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
