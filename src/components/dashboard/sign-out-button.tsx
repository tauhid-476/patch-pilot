"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, LogOut } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

export function SignOutButton({
  collapseInIconSidebar = false,
  className,
}: {
  collapseInIconSidebar?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [isPending, setIsPending] = useState(false);

  async function handleSignOut() {
    if (isPending) return;
    setIsPending(true);

    try {
      await authClient.signOut({
        fetchOptions: {
          onSuccess: () => {
            router.push("/");
            router.refresh();
          },
        },
      });
    } finally {
      setIsPending(false);
    }
  }

  const button = (
    <button
      type="button"
      onClick={handleSignOut}
      disabled={isPending}
      aria-label="Sign out"
      className={cn(
        "inline-flex h-8 w-full items-center justify-center gap-2 border border-paper/12 bg-ink-950 px-3 font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-300 transition-colors hover:border-coral/40 hover:text-coral disabled:cursor-wait disabled:opacity-60",
        collapseInIconSidebar &&
          "group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:px-0",
        className,
      )}
    >
      {isPending ? (
        <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
      ) : (
        <LogOut className="size-3.5 shrink-0" />
      )}
      <span
        className={cn(
          collapseInIconSidebar && "group-data-[collapsible=icon]:hidden",
        )}
      >
        {isPending ? "Signing out…" : "Sign out"}
      </span>
    </button>
  );

  if (!collapseInIconSidebar) {
    return button;
  }

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent
        side="right"
        className="hidden group-data-[collapsible=icon]:inline-flex"
      >
        Sign out
      </TooltipContent>
    </Tooltip>
  );
}
