"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, LoaderCircle, Play } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type DemoRunButtonProps = {
  label?: string;
  size?: "default" | "xs" | "sm" | "lg";
  variant?: "default" | "outline" | "secondary";
  className?: string;
  onStarted?: (reviewId: string) => void;
};

type DemoErrorState = {
  message: string;
  activeReviewId?: string | null;
  retryAfterSeconds?: number | null;
  needsKeys?: boolean;
};

export function DemoRunButton({
  label = "Run 1-Click Demo",
  size = "sm",
  variant = "default",
  className,
  onStarted,
}: DemoRunButtonProps) {
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const [errorState, setErrorState] = useState<DemoErrorState | null>(null);

  async function handleStartDemo() {
    if (starting) return;
    setStarting(true);
    setErrorState(null);

    try {
      const response = await fetch("/api/demo", {
        method: "POST",
        headers: { "content-type": "application/json" },
      });

      if (response.status === 401) {
        router.push("/login");
        return;
      }

      const body = (await response.json().catch(() => ({}))) as {
        reviewId?: string;
        error?: string;
        activeReviewId?: string;
        retryAfterSeconds?: number;
      };

      if (!response.ok || !body.reviewId) {
        setErrorState({
          message:
            body.error ?? "Could not launch the demo pipeline right now.",
          activeReviewId: body.activeReviewId ?? null,
          retryAfterSeconds: body.retryAfterSeconds ?? null,
          needsKeys: response.status === 503 || response.status === 422,
        });
        setStarting(false);
        return;
      }

      if (onStarted) {
        onStarted(body.reviewId);
      } else {
        router.push(`/dashboard/reviews/${body.reviewId}`);
      }
    } catch {
      setErrorState({
        message: "Could not reach the server to start the demo review.",
      });
      setStarting(false);
    }
  }

  return (
    <div className={cn("inline-flex flex-col items-start gap-2", className)}>
      <Button
        type="button"
        variant={variant}
        size={size}
        onClick={() => void handleStartDemo()}
        disabled={starting}
        data-testid="run-demo-button"
      >
        {starting ? (
          <LoaderCircle className="animate-spin" />
        ) : (
          <Play />
        )}
        {starting ? "Starting demo..." : label}
      </Button>

      {errorState ? (
        <Alert
          variant="destructive"
          className="max-w-md border-coral/40 bg-coral/10 text-left"
        >
          <AlertCircle className="size-4 text-coral" />
          <AlertTitle className="text-xs font-medium text-paper-50">
            {errorState.retryAfterSeconds
              ? `Demo rate limit (${errorState.retryAfterSeconds}s)`
              : "Demo unavailable"}
          </AlertTitle>
          <AlertDescription className="space-y-2 text-xs text-ink-300">
            <p>{errorState.message}</p>
            <div className="flex flex-wrap gap-2">
              {errorState.activeReviewId ? (
                <Link
                  href={`/dashboard/reviews/${errorState.activeReviewId}`}
                  className={buttonVariants({ variant: "outline", size: "xs" })}
                >
                  Inspect active demo
                  <ArrowRight className="size-3" />
                </Link>
              ) : null}
              {errorState.needsKeys ? (
                <Link
                  href="/dashboard/settings"
                  className={buttonVariants({ variant: "outline", size: "xs" })}
                >
                  Configure keys
                  <ArrowRight className="size-3" />
                </Link>
              ) : null}
            </div>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
