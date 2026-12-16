"use client";

import { useState } from "react";
import { Check, Columns2, Copy, FileCode2, Rows2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  parseSideBySideDiff,
  type SideBySideDiffFile,
} from "@/lib/reviews/detail";
import { cn } from "@/lib/utils";

export type SideBySideDiffViewerProps = {
  diffText: string;
  filePath: string;
  startLine?: number;
  patchLabel?: string;
  isVerified?: boolean;
};

export function SideBySideDiffViewer({
  diffText,
  filePath,
  startLine = 1,
  patchLabel,
  isVerified = false,
}: SideBySideDiffViewerProps) {
  const [mode, setMode] = useState<"split" | "unified">("split");
  const [copied, setCopied] = useState(false);

  const files: SideBySideDiffFile[] = parseSideBySideDiff(
    diffText,
    filePath,
    startLine,
  );

  function handleCopy() {
    navigator.clipboard
      ?.writeText(diffText)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {});
  }

  if (files.length === 0) {
    return (
      <div className="border border-dashed border-paper/15 bg-ink-950/60 px-4 py-3 font-mono text-xs text-ink-400">
        No patch hunks available to render.
      </div>
    );
  }

  return (
    <div
      data-testid="side-by-side-diff"
      className="overflow-hidden rounded-md border border-paper/10 bg-ink-950"
    >
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-paper/10 bg-ink-900 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 className="size-3.5 shrink-0 text-ink-400" />
          <span className="truncate font-mono text-xs text-paper-50">
            {files[0]?.filePath ?? filePath}
          </span>
          {patchLabel ? (
            <Badge
              variant="outline"
              className={cn(
                "h-5 rounded-sm px-1.5 font-mono text-[9px] uppercase tracking-[0.12em]",
                isVerified
                  ? "border-signal-400/40 bg-signal-400/10 text-signal-400"
                  : "border-paper/15 bg-ink-950 text-ink-300",
              )}
            >
              {patchLabel}
            </Badge>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label="Diff layout mode"
            className="inline-flex border border-paper/15 bg-ink-950 p-0.5"
          >
            <Button
              type="button"
              variant={mode === "split" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setMode("split")}
              className="h-6 rounded-none px-2 font-mono text-[10px] uppercase tracking-[0.1em]"
            >
              <Columns2 className="size-3" />
              Side-by-side
            </Button>
            <Button
              type="button"
              variant={mode === "unified" ? "secondary" : "ghost"}
              size="xs"
              onClick={() => setMode("unified")}
              className="h-6 rounded-none px-2 font-mono text-[10px] uppercase tracking-[0.1em]"
            >
              <Rows2 className="size-3" />
              Unified
            </Button>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={handleCopy}
            aria-label={copied ? "Copied diff" : "Copy diff"}
            className="h-7 px-2 font-mono text-[10px] text-ink-300"
          >
            {copied ? (
              <Check className="size-3 text-signal-400" />
            ) : (
              <Copy className="size-3" />
            )}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>

      {mode === "split" ? (
        <div className="overflow-x-auto">
          <div className="min-w-[680px]">
            <div className="grid grid-cols-2 border-b border-paper/10 bg-ink-900/60 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
              <div className="border-r border-paper/10 px-3 py-1.5">
                Before (Original)
              </div>
              <div className="px-3 py-1.5">
                After ({isVerified ? "Verified Patch" : "Proposed Patch"})
              </div>
            </div>

            {files.map((file) => (
              <div key={file.filePath}>
                {files.length > 1 ? (
                  <div className="border-b border-paper/10 bg-ink-900/80 px-3 py-1.5 font-mono text-[11px] text-paper-50">
                    {file.filePath}
                  </div>
                ) : null}

                {file.hunks.map((hunk, hunkIdx) => (
                  <div
                    key={`${file.filePath}-hunk-${hunkIdx}`}
                    className="border-b border-paper/10 last:border-b-0"
                  >
                    <div className="border-b border-paper/10 bg-ink-900/40 px-3 py-1 font-mono text-[11px] text-agent">
                      {hunk.header}
                    </div>

                    <div className="divide-y divide-paper/5 font-mono text-[12px] leading-6">
                      {hunk.rows.map((row, rowIdx) => (
                        <div
                          key={`${file.filePath}-${hunkIdx}-${rowIdx}`}
                          className="grid grid-cols-2"
                        >
                          {/* Left (Before) cell */}
                          <div
                            className={cn(
                              "flex min-w-0 border-r border-paper/10",
                              row.left?.type === "removed" && "bg-coral/12",
                              !row.left && "bg-ink-900/40",
                            )}
                          >
                            <span
                              className={cn(
                                "w-11 shrink-0 select-none border-r border-paper/10 px-2 text-right text-[11px]",
                                row.left?.type === "removed"
                                  ? "text-coral"
                                  : "text-ink-500",
                              )}
                            >
                              {row.left?.lineNumber ?? ""}
                            </span>
                            <span
                              aria-hidden="true"
                              className={cn(
                                "w-5 shrink-0 select-none text-center font-semibold",
                                row.left?.type === "removed"
                                  ? "text-coral"
                                  : "text-ink-600",
                              )}
                            >
                              {row.left?.type === "removed" ? "-" : " "}
                            </span>
                            <pre
                              className={cn(
                                "min-w-0 flex-1 overflow-x-auto whitespace-pre pr-3",
                                row.left?.type === "removed"
                                  ? "text-paper-50"
                                  : "text-ink-300",
                              )}
                            >
                              {row.left ? row.left.text || " " : " "}
                            </pre>
                          </div>

                          {/* Right (After) cell */}
                          <div
                            className={cn(
                              "flex min-w-0",
                              row.right?.type === "added" && "bg-signal-400/10",
                              !row.right && "bg-ink-900/40",
                            )}
                          >
                            <span
                              className={cn(
                                "w-11 shrink-0 select-none border-r border-paper/10 px-2 text-right text-[11px]",
                                row.right?.type === "added"
                                  ? "text-signal-400"
                                  : "text-ink-500",
                              )}
                            >
                              {row.right?.lineNumber ?? ""}
                            </span>
                            <span
                              aria-hidden="true"
                              className={cn(
                                "w-5 shrink-0 select-none text-center font-semibold",
                                row.right?.type === "added"
                                  ? "text-signal-400"
                                  : "text-ink-600",
                              )}
                            >
                              {row.right?.type === "added" ? "+" : " "}
                            </span>
                            <pre
                              className={cn(
                                "min-w-0 flex-1 overflow-x-auto whitespace-pre pr-3",
                                row.right?.type === "added"
                                  ? "text-paper-50"
                                  : "text-ink-300",
                              )}
                            >
                              {row.right ? row.right.text || " " : " "}
                            </pre>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-6 text-ink-300">
          {diffText.split("\n").map((line, idx) => {
            const isAdd = line.startsWith("+") && !line.startsWith("+++");
            const isDel = line.startsWith("-") && !line.startsWith("---");
            const isHunk = line.startsWith("@@");
            return (
              <div
                key={`unified-${idx}`}
                className={cn(
                  "px-2",
                  isAdd && "bg-signal-400/10 text-paper-50",
                  isDel && "bg-coral/12 text-paper-50",
                  isHunk && "bg-ink-900/60 text-agent",
                )}
              >
                {line || " "}
              </div>
            );
          })}
        </pre>
      )}
    </div>
  );
}
