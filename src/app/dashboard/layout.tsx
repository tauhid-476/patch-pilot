import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { requireServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireServerSession();

  return <DashboardShell user={session.user}>{children}</DashboardShell>;
}
