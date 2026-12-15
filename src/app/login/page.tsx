import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Check } from "lucide-react";
import { BrandLockup } from "@/components/brand/logo";
import { CornerMarks, SectionLabel } from "@/components/brand/blueprint";
import { LoginForm } from "@/components/auth/login-form";
import { VerificationLattice } from "@/components/auth/verification-lattice";
import { getAuthConfigStatus } from "@/lib/auth";
import { getServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in",
  description:
    "Sign in to PatchPilot with GitHub to review pull requests and verify fixes in a sandbox.",
};

const benefits = [
  "AST-indexed context from your codebase",
  "Verified patches with sandbox test logs",
  "Keys encrypted at rest, never logged",
];

export default async function LoginPage() {
  const session = await getServerSession();
  if (session) {
    redirect("/dashboard");
  }

  const { databaseConfigured, githubConfigured } = getAuthConfigStatus();

  return (
    <main className="relative grid min-h-dvh flex-1 bg-ink-950 text-paper-50 lg:grid-cols-[minmax(0,44%)_minmax(0,56%)]">
      {/* Form panel */}
      <section className="relative flex flex-col justify-between overflow-hidden px-6 py-8 sm:px-10 lg:border-r lg:border-paper/10 lg:px-12 xl:px-20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-blueprint-dark opacity-70 lg:hidden"
        />

        <div className="relative z-10 flex items-center justify-between">
          <Link
            href="/"
            aria-label="PatchPilot home"
            className="inline-flex items-center text-paper-50"
          >
            <BrandLockup markClassName="size-6" wordmarkClassName="text-base" />
          </Link>
          <Link
            href="/"
            className="group inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400 transition-colors hover:text-paper-50"
          >
            <ArrowLeft className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
            Back home
          </Link>
        </div>

        <div className="relative z-10 mx-auto w-full max-w-[400px] py-12">
          <CornerMarks className="text-ink-500" />

          <SectionLabel className="text-ink-400">Sign in</SectionLabel>
          <h1 className="mt-5 text-[2.4rem] font-semibold leading-[1.02] tracking-[-0.045em] text-paper-50 sm:text-[2.65rem]">
            Sign in to PatchPilot
          </h1>
          <p className="mt-4 max-w-[36ch] text-sm leading-relaxed text-ink-400">
            Connect GitHub, pick your repositories, and let PatchPilot review
            and prove every fix.
          </p>

          <LoginForm
            databaseConfigured={databaseConfigured}
            githubConfigured={githubConfigured}
          />

          <ul className="mt-9 space-y-3 border-t border-paper/10 pt-6">
            {benefits.map((benefit) => (
              <li
                key={benefit}
                className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink-300"
              >
                <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center border border-signal-400/40 bg-signal-400/10">
                  <Check
                    className="size-2.5 text-signal-400"
                    strokeWidth={3}
                  />
                </span>
                {benefit}
              </li>
            ))}
          </ul>
        </div>

        <div className="relative z-10 flex flex-col gap-2 border-t border-paper/10 pt-5 text-[10.5px] text-ink-500 sm:flex-row sm:items-center sm:justify-between">
          <span className="font-mono uppercase tracking-[0.12em]">
            © 2026 PatchPilot
          </span>
          <Link
            href="/health"
            className="inline-flex items-center gap-2 font-mono uppercase tracking-[0.12em] transition-colors hover:text-paper-50"
          >
            <span className="size-1.5 rounded-full bg-signal-400" />
            System status
          </Link>
          <span className="hidden xl:inline">
            Terms of Use · Privacy Policy
          </span>
        </div>
      </section>

      {/* Ambient brand panel */}
      <section aria-hidden="true" className="relative hidden lg:block">
        <VerificationLattice />
      </section>
    </main>
  );
}
