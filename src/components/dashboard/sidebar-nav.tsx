"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  FolderGit2,
  GitPullRequest,
  LayoutDashboard,
  Settings,
  type LucideIcon,
} from "lucide-react";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

type NavItem = {
  label: string;
  href: string | null;
  icon: LucideIcon;
  badge: string | null;
};

const navItems: readonly NavItem[] = [
  {
    label: "Overview",
    href: "/dashboard",
    icon: LayoutDashboard,
    badge: null,
  },
  {
    label: "Repositories",
    href: "/dashboard/repos",
    icon: FolderGit2,
    badge: null,
  },
  {
    label: "Reviews",
    href: "/dashboard/reviews",
    icon: GitPullRequest,
    badge: null,
  },
  {
    label: "Settings",
    href: "/dashboard/settings",
    icon: Settings,
    badge: null,
  },
];

export function SidebarNav() {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();

  const healthActive = pathname.startsWith("/health");

  return (
    <>
      <SidebarGroup className="px-2 py-4">
        <SidebarGroupLabel className="mono-label h-7 rounded-none px-2 text-[9.5px] text-ink-500">
          [ Workspace ]
        </SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu aria-label="Dashboard navigation" className="gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/dashboard"
                  ? pathname === "/dashboard"
                  : Boolean(item.href && pathname.startsWith(item.href));

              if (item.href) {
                return (
                  <SidebarMenuItem key={item.label}>
                    <SidebarMenuButton
                      isActive={active}
                      tooltip={item.label}
                      render={
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          onClick={() => setOpenMobile(false)}
                        />
                      }
                      className={cn(
                        "relative h-9 rounded-none px-3 text-sm transition-colors group-data-[collapsible=icon]:justify-center",
                        active
                          ? "bg-ink-800 font-medium text-paper-50 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:bg-signal-400 group-data-[collapsible=icon]:before:inset-y-0"
                          : "text-ink-400 hover:bg-ink-850 hover:text-paper-50",
                      )}
                    >
                      <Icon
                        className={cn(
                          "size-4",
                          active ? "text-signal-400" : "text-ink-500",
                        )}
                      />
                      <span className="group-data-[collapsible=icon]:hidden">
                        {item.label}
                      </span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              }

              return (
                <SidebarMenuItem key={item.label}>
                  <SidebarMenuButton
                    disabled
                    aria-disabled="true"
                    tooltip={`${item.label} (${item.badge})`}
                    className="h-9 cursor-not-allowed rounded-none px-3 text-sm text-ink-500 group-data-[collapsible=icon]:justify-center"
                  >
                    <Icon className="size-4 text-ink-500" />
                    <span className="group-data-[collapsible=icon]:hidden">
                      {item.label}
                    </span>
                  </SidebarMenuButton>
                  {item.badge ? (
                    <SidebarMenuBadge className="top-2 right-2 h-5 rounded-none border border-paper/10 px-1.5 font-mono text-[8.5px] uppercase tracking-wider text-ink-500">
                      {item.badge}
                    </SidebarMenuBadge>
                  ) : null}
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>

      <SidebarSeparator className="mx-0 bg-paper/10" />

      <SidebarGroup className="px-2 py-3">
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={healthActive}
                tooltip="System health"
                render={
                  <Link
                    href="/health"
                    aria-current={healthActive ? "page" : undefined}
                    onClick={() => setOpenMobile(false)}
                  />
                }
                className="h-8 rounded-none px-3 text-xs text-ink-400 hover:bg-ink-850 hover:text-paper-50 group-data-[collapsible=icon]:justify-center"
              >
                <Activity className="size-3.5 text-signal-400" />
                <span className="group-data-[collapsible=icon]:hidden">
                  System health
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </>
  );
}
