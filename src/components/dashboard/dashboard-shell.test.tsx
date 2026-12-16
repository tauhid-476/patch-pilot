import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/repos",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { DashboardShell } from "./dashboard-shell";

const USER = {
  id: "user_1",
  name: "Tauhid",
  email: "tauhid@example.com",
};

describe("DashboardShell", () => {
  it("renders expanded sidebar with trigger, rail, and active navigation", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <DashboardShell user={USER} defaultSidebarOpen={true}>
          <div>Workspace body</div>
        </DashboardShell>
      </TooltipProvider>,
    );

    expect(html).toContain('data-state="expanded"');
    expect(html).toContain('data-slot="sidebar-trigger"');
    expect(html).toContain('data-slot="sidebar-rail"');
    expect(html).toContain("Repositories");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("Workspace body");
  });

  it("renders collapsed icon sidebar state when defaultSidebarOpen is false", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <DashboardShell user={USER} defaultSidebarOpen={false}>
          <div>Workspace body</div>
        </DashboardShell>
      </TooltipProvider>,
    );

    expect(html).toContain('data-state="collapsed"');
    expect(html).toContain('data-collapsible="icon"');
  });
});
