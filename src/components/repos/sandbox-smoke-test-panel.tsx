"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Box,
  CheckCircle2,
  GitBranch,
  LoaderCircle,
  Play,
  PowerOff,
  Terminal,
  Wrench,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { PublicRepository } from "@/lib/repos/service";
import type { SandboxBaselineResult } from "@/lib/sandbox/harness";
import { cn } from "@/lib/utils";

export type SandboxSmokeTestPanelProps = {
  repositories: PublicRepository[];
  selectedRepoId: string | null;
  onSelectRepo: (repoId: string) => void;
  hasE2bCredential?: boolean;
  initialResult?: SandboxBaselineResult | null;
};

function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) return `${durationMs}ms`;
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function statusBadgeTone(
  status: SandboxBaselineResult["status"],
): { label: string; className: string } {
  switch (status) {
    case "passed":
      return {
        label: "BASELINE PASSED",
        className: "border-signal-400/40 bg-signal-400/10 text-signal-400",
      };
    case "failed":
      return {
        label: "BASELINE FAILED",
        className: "border-coral/40 bg-coral/10 text-coral",
      };
    case "skipped":
      return {
        label: "BASELINE SKIPPED",
        className: "border-amber/40 bg-amber/10 text-amber",
      };
    case "error":
      return {
        label: "STAGE ERROR",
        className: "border-coral/40 bg-coral/10 text-coral",
      };
  }
}

function buildCombinedSmokeLogs(result: SandboxBaselineResult): string {
  const sections: string[] = [];

  if (result.clone) {
    sections.push(
      `=== [01 CLONE] ${result.repoFullName}@${result.branch} (${result.clone.ok ? "ok" : "failed"}, ${formatDurationMs(result.clone.durationMs)}) ===\n${result.clone.logs || "(no output)"}`,
    );
  }
  if (result.install) {
    sections.push(
      `=== [02 INSTALL] ${result.install.command ?? "auto"} (${result.install.status}, exit ${result.install.exitCode ?? "—"}, ${formatDurationMs(result.install.durationMs)}) ===\n${result.install.logs || "(no output)"}`,
    );
  }
  if (result.baseline) {
    sections.push(
      `=== [03 BASELINE] ${result.baseline.command ?? "auto"} (${result.baseline.status}, exit ${result.baseline.exitCode ?? "—"}, ${formatDurationMs(result.baseline.durationMs)}) ===\n${result.baseline.logs || "(no output)"}`,
    );
  }

  return sections.join("\n\n");
}

export function SandboxSmokeTestPanel({
  repositories,
  selectedRepoId,
  onSelectRepo,
  hasE2bCredential = true,
  initialResult = null,
}: SandboxSmokeTestPanelProps) {
  const selectedRepo =
    repositories.find((repo) => repo.id === selectedRepoId) ??
    repositories[0] ??
    null;

  const [branchByRepo, setBranchByRepo] = useState<Record<string, string>>({});
  const [installCommand, setInstallCommand] = useState("");
  const [testCommand, setTestCommand] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultsByRepo, setResultsByRepo] = useState<
    Record<string, SandboxBaselineResult>
  >(() =>
    initialResult && selectedRepo
      ? { [selectedRepo.id]: initialResult }
      : {},
  );

  if (!selectedRepo) {
    return null;
  }

  const branchValue = branchByRepo[selectedRepo.id] ?? selectedRepo.defaultBranch;
  const activeResult = resultsByRepo[selectedRepo.id] ?? null;
  const isE2bKeyError = Boolean(
    error &&
      (error.toLowerCase().includes("e2b") ||
        error.toLowerCase().includes("settings") ||
        error.toLowerCase().includes("key")),
  );

  async function handleRunSmokeTest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRepo || running) return;

    setRunning(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/repos/${selectedRepo.id}/sandbox-smoke-test`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            branch: branchValue.trim() || selectedRepo.defaultBranch,
            ...(installCommand.trim()
              ? { installCommand: installCommand.trim() }
              : {}),
            ...(testCommand.trim() ? { testCommand: testCommand.trim() } : {}),
          }),
        },
      );

      const data = (await response.json().catch(() => null)) as {
        result?: SandboxBaselineResult;
        error?: string;
      } | null;

      if (!response.ok || !data?.result) {
        throw new Error(
          data?.error ?? "Sandbox smoke test failed. Retry in a moment.",
        );
      }

      const result = data.result;
      setResultsByRepo((prev) => ({
        ...prev,
        [selectedRepo.id]: result,
      }));
    } catch (smokeError) {
      setError(
        smokeError instanceof Error
          ? smokeError.message
          : "Could not run sandbox smoke test.",
      );
    } finally {
      setRunning(false);
    }
  }

  const statusTone = activeResult
    ? statusBadgeTone(activeResult.status)
    : null;
  const combinedLogs = activeResult
    ? buildCombinedSmokeLogs(activeResult)
    : "";

  return (
    <section
      id="sandbox-smoke-test"
      aria-labelledby="sandbox-smoke-test-heading"
      className="space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mono-label text-[10px] text-sandbox">
            [ Sandbox Harness ]
          </p>
          <h2
            id="sandbox-smoke-test-heading"
            className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper-50"
          >
            E2B sandbox smoke test
          </h2>
          <p className="mt-0.5 text-xs text-ink-400">
            Spins up a Firecracker microVM with your BYOK E2B key,
            shallow-clones the branch, installs dependencies, runs the baseline
            test command, and kills the sandbox in a{" "}
            <code className="font-mono text-ink-200">finally</code> block.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {repositories.length > 1 ? (
            <Select
              value={selectedRepo.id}
              onValueChange={(value) => {
                if (value) {
                  onSelectRepo(value);
                  setError(null);
                }
              }}
            >
              <SelectTrigger
                aria-label="Select repository for sandbox smoke test"
                size="sm"
                className="min-w-52 rounded-md border-paper/15 bg-ink-900 font-mono text-xs text-paper-50"
              >
                <SelectValue>{selectedRepo.fullName}</SelectValue>
              </SelectTrigger>
              <SelectContent className="rounded-md border border-paper/15 bg-ink-900 text-paper-50">
                {repositories.map((repo) => (
                  <SelectItem
                    key={repo.id}
                    value={repo.id}
                    className="rounded-sm font-mono text-xs text-paper-50 focus:bg-ink-800"
                  >
                    {repo.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Badge
              variant="outline"
              className="h-7 rounded-sm border-paper/15 bg-ink-900 px-2.5 font-mono text-[11px] text-ink-200"
            >
              {selectedRepo.fullName}
            </Badge>
          )}

          <Badge
            variant="outline"
            className={cn(
              "h-7 rounded-sm px-2.5 font-mono text-[10px] uppercase tracking-[0.12em]",
              hasE2bCredential
                ? "border-sandbox/35 bg-sandbox/10 text-sandbox"
                : "border-amber/35 bg-amber/10 text-amber",
            )}
          >
            <Box className="size-3" />
            {hasE2bCredential ? "BYOK E2B Ready" : "E2B Key Missing"}
          </Badge>
        </div>
      </div>

      {!hasE2bCredential ? (
        <Alert className="border-amber/35 bg-amber/10 text-amber">
          <AlertCircle className="size-4" />
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
            E2B API key required
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-xs leading-relaxed text-ink-200">
            <span>
              Add your BYOK E2B key in Settings to run isolated sandbox smoke
              tests.
            </span>
            <Link
              href="/dashboard/settings"
              className={buttonVariants({ variant: "outline", size: "xs" })}
            >
              Configure E2B key
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="overflow-hidden rounded-lg border border-paper/10 bg-ink-900">
        <form
          onSubmit={handleRunSmokeTest}
          className="grid gap-3 border-b border-paper/10 bg-ink-950/60 p-4 md:grid-cols-12 md:items-end"
        >
          <div className="space-y-1.5 md:col-span-3">
            <Label
              htmlFor="sandbox-branch"
              className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400"
            >
              Branch
            </Label>
            <div className="relative">
              <GitBranch className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-ink-500" />
              <Input
                id="sandbox-branch"
                value={branchValue}
                onChange={(event) =>
                  setBranchByRepo((prev) => ({
                    ...prev,
                    [selectedRepo.id]: event.target.value,
                  }))
                }
                placeholder={selectedRepo.defaultBranch}
                className="h-9 border-paper/15 bg-ink-900 pl-9 font-mono text-xs text-paper-50 placeholder:text-ink-500"
              />
            </div>
          </div>

          <div className="space-y-1.5 md:col-span-3">
            <Label
              htmlFor="sandbox-install-cmd"
              className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400"
            >
              Install command (optional)
            </Label>
            <div className="relative">
              <Wrench className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-ink-500" />
              <Input
                id="sandbox-install-cmd"
                value={installCommand}
                onChange={(event) => setInstallCommand(event.target.value)}
                placeholder="Auto-detect"
                className="h-9 border-paper/15 bg-ink-900 pl-9 font-mono text-xs text-paper-50 placeholder:text-ink-500"
              />
            </div>
          </div>

          <div className="space-y-1.5 md:col-span-4">
            <Label
              htmlFor="sandbox-test-cmd"
              className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400"
            >
              Baseline test command (optional)
            </Label>
            <div className="relative">
              <Terminal className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-ink-500" />
              <Input
                id="sandbox-test-cmd"
                value={testCommand}
                onChange={(event) => setTestCommand(event.target.value)}
                placeholder="Auto-detect (npm/pnpm test or pytest)"
                className="h-9 border-paper/15 bg-ink-900 pl-9 font-mono text-xs text-paper-50 placeholder:text-ink-500"
              />
            </div>
          </div>

          <div className="md:col-span-2">
            <Button
              type="submit"
              disabled={running}
              className="h-9 w-full"
            >
              {running ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5" />
              )}
              {running ? "Running..." : "Sandbox smoke test"}
            </Button>
          </div>
        </form>

        <div className="space-y-4 p-4">
          {error ? (
            <Alert
              variant="destructive"
              className="border-coral/35 bg-coral/10 text-coral"
            >
              <AlertCircle className="size-4" />
              <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
                Sandbox smoke test failed
              </AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-xs leading-relaxed text-ink-200">
                <span>{error}</span>
                {isE2bKeyError ? (
                  <Link
                    href="/dashboard/settings"
                    className={buttonVariants({
                      variant: "outline",
                      size: "xs",
                    })}
                  >
                    Open Settings
                  </Link>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}

          {!activeResult ? (
            <div className="border border-dashed border-paper/15 bg-ink-950/50 px-5 py-7 text-center">
              <p className="font-mono text-xs text-ink-300">
                Run a baseline sandbox smoke test against{" "}
                <span className="text-paper-50">{selectedRepo.fullName}</span>{" "}
                ({branchValue}).
              </p>
              <p className="mt-1 text-xs text-ink-500">
                Captures clone, install, baseline test exit code + redacted
                logs, and teardown verification.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border border-paper/10 bg-ink-950/70 px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {statusTone ? (
                    <Badge
                      variant="outline"
                      className={cn(
                        "h-6 rounded-sm px-2 font-mono text-[10px] uppercase tracking-[0.12em]",
                        statusTone.className,
                      )}
                    >
                      {activeResult.status === "passed" ? (
                        <CheckCircle2 className="size-3" />
                      ) : (
                        <AlertCircle className="size-3" />
                      )}
                      {statusTone.label}
                    </Badge>
                  ) : null}

                  <Badge
                    variant="outline"
                    className={cn(
                      "h-6 rounded-sm px-2 font-mono text-[10px] uppercase tracking-[0.12em]",
                      activeResult.teardown.killed
                        ? "border-signal-400/35 bg-signal-400/10 text-signal-400"
                        : "border-amber/35 bg-amber/10 text-amber",
                    )}
                  >
                    <PowerOff className="size-3" />
                    {activeResult.teardown.killed
                      ? `Sandbox killed (${formatDurationMs(activeResult.teardown.durationMs)})`
                      : "Teardown attempted"}
                  </Badge>

                  {activeResult.sandboxId ? (
                    <span className="font-mono text-[11px] text-ink-400">
                      id:{" "}
                      <code className="text-ink-200">
                        {activeResult.sandboxId}
                      </code>
                    </span>
                  ) : null}
                </div>

                <span className="font-mono text-[11px] text-ink-400">
                  total {formatDurationMs(activeResult.totalDurationMs)} ·{" "}
                  {activeResult.credentialSource === "user"
                    ? "BYOK key"
                    : "platform key"}
                </span>
              </div>

              {activeResult.errorMessage ? (
                <Alert
                  variant="destructive"
                  className="border-coral/35 bg-coral/10 text-coral"
                >
                  <AlertCircle className="size-4" />
                  <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
                    Stopped at {activeResult.stage} stage
                  </AlertTitle>
                  <AlertDescription className="text-xs leading-relaxed text-ink-200">
                    {activeResult.errorMessage}
                  </AlertDescription>
                </Alert>
              ) : null}

              <div className="grid gap-px border border-paper/10 bg-paper/10 sm:grid-cols-3">
                <div className="bg-ink-950 p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    01 · Shallow clone
                  </p>
                  <p className="mt-1.5 font-mono text-xs text-paper-50">
                    {activeResult.clone?.ok ? "Cloned" : "Failed"} ·{" "}
                    {activeResult.branch}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-500">
                    {activeResult.clone
                      ? formatDurationMs(activeResult.clone.durationMs)
                      : "—"}
                  </p>
                </div>

                <div className="bg-ink-950 p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    02 · Dependencies
                  </p>
                  <p className="mt-1.5 truncate font-mono text-xs text-paper-50">
                    {activeResult.install
                      ? `${activeResult.install.status.toUpperCase()}${
                          activeResult.install.command
                            ? ` · ${activeResult.install.command}`
                            : ""
                        }`
                      : "Not reached"}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-500">
                    {activeResult.install
                      ? `exit ${activeResult.install.exitCode ?? "—"} · ${formatDurationMs(activeResult.install.durationMs)}`
                      : "—"}
                  </p>
                </div>

                <div className="bg-ink-950 p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    03 · Baseline tests
                  </p>
                  <p className="mt-1.5 truncate font-mono text-xs text-paper-50">
                    {activeResult.baseline
                      ? `${activeResult.baseline.status.toUpperCase()}${
                          activeResult.baseline.command
                            ? ` · ${activeResult.baseline.command}`
                            : ""
                        }`
                      : "Not reached"}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-500">
                    {activeResult.baseline
                      ? `exit ${activeResult.baseline.exitCode ?? "—"} · ${formatDurationMs(activeResult.baseline.durationMs)}`
                      : "—"}
                  </p>
                </div>
              </div>

              {combinedLogs ? (
                <CodeBlock
                  size="sm"
                  className="rounded-md border border-paper/10 bg-ink-950"
                >
                  <CodeBlockHeader className="justify-between border-b border-paper/10 pb-2 pr-10">
                    <CodeBlockTitle className="font-mono text-xs text-ink-200">
                      Captured sandbox logs (redacted)
                    </CodeBlockTitle>
                    <CodeBlockActions>
                      <CodeBlockCopyButton value={combinedLogs} />
                    </CodeBlockActions>
                  </CodeBlockHeader>
                  <CodeBlockContent className="max-h-72 text-xs leading-5 text-ink-200">
                    {combinedLogs}
                  </CodeBlockContent>
                </CodeBlock>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
