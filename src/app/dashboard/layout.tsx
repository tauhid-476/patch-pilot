import { cookies } from "next/headers";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { requireServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [session, cookieStore] = await Promise.all([
    requireServerSession(),
    cookies(),
  ]);
  const sidebarCookie = cookieStore.get("sidebar_state")?.value;
  const defaultSidebarOpen = sidebarCookie !== "false";

  return (
    <DashboardShell
      user={session.user}
      defaultSidebarOpen={defaultSidebarOpen}
    >
      {children}
    </DashboardShell>
  );
}
