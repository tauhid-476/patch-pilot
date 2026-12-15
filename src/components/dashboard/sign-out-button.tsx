"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, LogOut } from "lucide-react";
import { authClient } from "@/lib/auth-client";

export function SignOutButton() {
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

  return (
    <button
      type="button"
      onClick={handleSignOut}
      disabled={isPending}
      className="inline-flex h-8 w-full items-center justify-center gap-2 border border-paper/12 bg-ink-950 px-3 font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-300 transition-colors hover:border-coral/40 hover:text-coral disabled:cursor-wait disabled:opacity-60"
    >
      {isPending ? (
        <LoaderCircle className="size-3.5 animate-spin" />
      ) : (
        <LogOut className="size-3.5" />
      )}
      {isPending ? "Signing out…" : "Sign out"}
    </button>
  );
}
