"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Braces,
  ChevronLeft,
  ChevronRight,
  FileCode2,
  Hash,
  LoaderCircle,
  RefreshCw,
  Search,
} from "lucide-react";
import { CornerMarks } from "@/components/brand/blueprint";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  RepoChunkFileSummary,
  StoredCodeChunk,
} from "@/lib/indexing/repository";
import type { RepoChunksResponse } from "@/lib/indexing/service";
import type { PublicRepository } from "@/lib/repos/service";
import { cn } from "@/lib/utils";

const PAGE_LIMIT = 30;

export type ChunkBrowserProps = {
  repositories: PublicRepository[];
  selectedRepoId: string | null;
  onSelectRepo: (repoId: string) => void;
  onTriggerIndex: (repo: PublicRepository) => Promise<void>;
  indexingRepoId: string | null;
  refreshKey?: number;
  initialSnapshot?: RepoChunksResponse | null;
};

type FetchResultState = {
  queryKey: string;
  files: RepoChunkFileSummary[];
  chunks: StoredCodeChunk[];
  total: number;
  error: string | null;
};

export function ChunkBrowser({
  repositories,
  selectedRepoId,
  onSelectRepo,
  onTriggerIndex,
  indexingRepoId,
  refreshKey = 0,
  initialSnapshot = null,
}: ChunkBrowserProps) {
  const selectedRepo =
    repositories.find((repo) => repo.id === selectedRepoId) ??
    repositories[0] ??
    null;

  const [searchQuery, setSearchQuery] = useState("");
  const [languageFilter, setLanguageFilter] = useState("all");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);

  const queryKey = selectedRepo
    ? JSON.stringify({
        repoId: selectedRepo.id,
        q: searchQuery.trim(),
        language: languageFilter,
        filePath: selectedFilePath,
        offset,
        refreshKey,
        reloadNonce,
      })
    : "";

  const isInitialHydrated = Boolean(
    selectedRepo &&
      initialSnapshot?.repository.id === selectedRepo.id &&
      searchQuery.trim() === "" &&
      languageFilter === "all" &&
      selectedFilePath === null &&
      offset === 0 &&
      refreshKey === 0 &&
      reloadNonce === 0,
  );

  const [fetchState, setFetchState] = useState<FetchResultState>(() => ({
    queryKey: isInitialHydrated ? queryKey : "",
    files: isInitialHydrated ? (initialSnapshot?.files ?? []) : [],
    chunks: isInitialHydrated ? (initialSnapshot?.chunks ?? []) : [],
    total: isInitialHydrated ? (initialSnapshot?.total ?? 0) : 0,
    error: null,
  }));

  useEffect(() => {
    if (!selectedRepo || isInitialHydrated) {
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({
      limit: String(PAGE_LIMIT),
      offset: String(offset),
    });
    if (searchQuery.trim()) {
      params.set("q", searchQuery.trim());
    }
    if (languageFilter !== "all") {
      params.set("language", languageFilter);
    }
    if (selectedFilePath) {
      params.set("filePath", selectedFilePath);
    }

    fetch(`/api/repos/${selectedRepo.id}/chunks?${params.toString()}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as
          | (RepoChunksResponse & { error?: string })
          | null;
        if (!response.ok || !data) {
          throw new Error(
            data?.error ?? "Could not load repository chunks.",
          );
        }
        setFetchState({
          queryKey,
          files: data.files,
          chunks: data.chunks,
          total: data.total,
          error: null,
        });
      })
      .catch((fetchError: unknown) => {
        if (
          fetchError instanceof DOMException &&
          fetchError.name === "AbortError"
        ) {
          return;
        }
        setFetchState((prev) => ({
          ...prev,
          queryKey,
          error:
            fetchError instanceof Error
              ? fetchError.message
              : "Could not load repository chunks.",
        }));
      });

    return () => controller.abort();
  }, [
    selectedRepo,
    isInitialHydrated,
    queryKey,
    searchQuery,
    languageFilter,
    selectedFilePath,
    offset,
  ]);

  const files = useMemo(
    () =>
      isInitialHydrated
        ? (initialSnapshot?.files ?? [])
        : fetchState.files,
    [isInitialHydrated, initialSnapshot, fetchState.files],
  );
  const chunks = isInitialHydrated
    ? (initialSnapshot?.chunks ?? [])
    : fetchState.chunks;
  const total = isInitialHydrated
    ? (initialSnapshot?.total ?? 0)
    : fetchState.total;
  const error = isInitialHydrated ? null : fetchState.error;
  const loading = Boolean(
    selectedRepo && !isInitialHydrated && fetchState.queryKey !== queryKey,
  );

  const availableLanguages = useMemo(() => {
    const langs = new Set(files.map((file) => file.language));
    return ["all", ...Array.from(langs).sort()];
  }, [files]);

  if (!selectedRepo) {
    return null;
  }

  const isIndexing =
    indexingRepoId === selectedRepo.id || selectedRepo.status === "indexing";
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(total, offset + chunks.length);

  return (
    <section
      id="chunk-browser"
      aria-labelledby="chunk-browser-heading"
      className="space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mono-label text-[10px] text-ink-400">
            [ Chunk Browser ]
          </p>
          <h2
            id="chunk-browser-heading"
            className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper-50"
          >
            AST &amp; line-window chunks
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {repositories.length > 1 ? (
            <Select
              value={selectedRepo.id}
              onValueChange={(value) => {
                if (value) onSelectRepo(value);
              }}
            >
              <SelectTrigger
                aria-label="Select repository to inspect chunks"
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
                    {repo.fullName} ({repo.chunkCount})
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
            className="h-7 rounded-sm border-signal-400/35 bg-signal-400/10 px-2.5 font-mono text-[10px] uppercase tracking-[0.12em] text-signal-400"
          >
            {selectedRepo.chunkCount}{" "}
            {selectedRepo.chunkCount === 1 ? "chunk" : "chunks"}
          </Badge>

          <Badge
            variant="outline"
            className="h-7 rounded-sm border-paper/15 bg-ink-900 px-2.5 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-300"
          >
            {files.length} {files.length === 1 ? "file" : "files"}
          </Badge>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isIndexing}
            onClick={() => void onTriggerIndex(selectedRepo)}
          >
            <RefreshCw
              className={cn("size-3.5", isIndexing && "animate-spin")}
            />
            {isIndexing
              ? "Indexing..."
              : selectedRepo.chunkCount > 0
                ? "Re-index"
                : "Index files"}
          </Button>
        </div>
      </div>

      {error ? (
        <Alert
          variant="destructive"
          className="border-coral/35 bg-coral/10 text-coral"
        >
          <AlertCircle className="size-4" />
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
            Failed to load chunks
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-xs text-ink-200">
            <span>{error}</span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {files.length === 0 && !loading && !error ? (
        <Empty className="relative rounded-lg border border-dashed border-paper/15 bg-blueprint-dark px-6 py-10">
          <CornerMarks />
          <EmptyHeader>
            <EmptyMedia
              variant="icon"
              className="size-10 rounded-none border border-paper/15 bg-ink-900 text-signal-400"
            >
              <Braces className="size-5" />
            </EmptyMedia>
            <EmptyTitle className="text-base font-medium text-paper-50">
              No chunks indexed for {selectedRepo.fullName}
            </EmptyTitle>
            <EmptyDescription className="text-sm text-ink-400">
              Fetch repository files and parse TS, TSX, JS, and Python symbols
              with web-tree-sitter (plus line-window fallback for other text).
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              type="button"
              disabled={isIndexing}
              onClick={() => void onTriggerIndex(selectedRepo)}
            >
              {isIndexing ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              {isIndexing ? "Indexing repository..." : "Index repository"}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="overflow-hidden rounded-lg border border-paper/10 bg-ink-900">
          {/* Filter toolbar */}
          <div className="flex flex-col gap-2.5 border-b border-paper/10 bg-ink-950/60 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-ink-500" />
              <Input
                type="search"
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  setOffset(0);
                }}
                placeholder="Filter by symbol name or file path..."
                aria-label="Filter chunks by symbol or file path"
                className="h-8 border-paper/15 bg-ink-950 pl-9 font-mono text-xs text-paper-50 placeholder:text-ink-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <Select
                value={languageFilter}
                onValueChange={(value) => {
                  if (value) {
                    setLanguageFilter(value);
                    setOffset(0);
                  }
                }}
              >
                <SelectTrigger
                  aria-label="Filter chunks by language"
                  size="sm"
                  className="min-w-36 rounded-md border-paper/15 bg-ink-950 font-mono text-xs text-paper-50"
                >
                  <SelectValue>
                    {languageFilter === "all"
                      ? "All languages"
                      : languageFilter}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent className="rounded-md border border-paper/15 bg-ink-900 text-paper-50">
                  {availableLanguages.map((lang) => (
                    <SelectItem
                      key={lang}
                      value={lang}
                      className="rounded-sm font-mono text-xs text-paper-50 focus:bg-ink-800"
                    >
                      {lang === "all" ? "All languages" : lang}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid divide-y divide-paper/10 lg:grid-cols-[290px_1fr] lg:divide-x lg:divide-y-0">
            {/* Indexed files list */}
            <div className="bg-ink-950/40">
              <div className="flex items-center justify-between border-b border-paper/10 px-3 py-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                  Indexed files
                </span>
                <span className="font-mono text-[10px] text-ink-500">
                  SHA-256 tracked
                </span>
              </div>

              <div className="max-h-[460px] divide-y divide-paper/5 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFilePath(null);
                    setOffset(0);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between px-3 py-2 text-left font-mono text-xs transition-colors hover:bg-ink-850",
                    selectedFilePath === null
                      ? "bg-ink-800 text-signal-400"
                      : "text-ink-300",
                  )}
                >
                  <span>All files</span>
                  <span className="text-[11px] text-ink-500">
                    {selectedRepo.chunkCount}
                  </span>
                </button>

                {files.map((file) => {
                  const active = selectedFilePath === file.filePath;
                  return (
                    <button
                      key={file.filePath}
                      type="button"
                      onClick={() => {
                        setSelectedFilePath(file.filePath);
                        setOffset(0);
                      }}
                      className={cn(
                        "flex w-full flex-col gap-1 px-3 py-2 text-left transition-colors hover:bg-ink-850",
                        active ? "bg-ink-800 text-paper-50" : "text-ink-300",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
                          <FileCode2
                            className={cn(
                              "size-3.5 shrink-0",
                              active ? "text-signal-400" : "text-ink-500",
                            )}
                          />
                          <span className="truncate">{file.filePath}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-ink-500">
                          {file.chunkCount}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pl-5 font-mono text-[10px] text-ink-500">
                        <span>{file.language}</span>
                        <span
                          title={`sha256: ${file.fileHash}`}
                          className="inline-flex items-center gap-0.5"
                        >
                          <Hash className="size-2.5" />
                          {file.fileHash.slice(0, 8)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Chunks viewer */}
            <div className="flex min-w-0 flex-col">
              <div className="flex items-center justify-between border-b border-paper/10 px-4 py-2">
                <span className="font-mono text-[11px] text-ink-400">
                  {loading
                    ? "Loading chunks..."
                    : total === 0
                      ? "0 matching chunks"
                      : `Showing ${pageStart}–${pageEnd} of ${total} chunks`}
                </span>
                {selectedFilePath ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setSelectedFilePath(null);
                      setOffset(0);
                    }}
                    className="font-mono text-[10px] text-ink-400"
                  >
                    Clear file filter
                  </Button>
                ) : null}
              </div>

              <div className="max-h-[460px] space-y-3 overflow-y-auto p-4">
                {loading && chunks.length === 0 ? (
                  <div className="flex items-center gap-2 py-8 font-mono text-xs text-ink-400">
                    <LoaderCircle className="size-4 animate-spin text-signal-400" />
                    Loading indexed chunks...
                  </div>
                ) : chunks.length === 0 ? (
                  <p className="py-8 text-center font-mono text-xs text-ink-400">
                    No chunks match your current filter.
                  </p>
                ) : (
                  chunks.map((chunk) => (
                    <CodeBlock
                      key={chunk.id}
                      size="sm"
                      className="rounded-md border border-paper/10 bg-ink-950"
                    >
                      <CodeBlockHeader className="flex-wrap justify-between border-b border-paper/10 pb-2 pr-10">
                        <CodeBlockTitle className="flex flex-wrap items-center gap-2 font-mono text-xs">
                          {chunk.symbolName ? (
                            <span className="font-semibold text-signal-400">
                              {chunk.symbolName}
                            </span>
                          ) : (
                            <Badge
                              variant="outline"
                              className="h-5 rounded-sm border-paper/15 px-1.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-400"
                            >
                              line window
                            </Badge>
                          )}
                          <span className="truncate text-ink-300">
                            {chunk.filePath}
                          </span>
                          <span className="text-ink-500">
                            L{chunk.startLine}–L{chunk.endLine}
                          </span>
                        </CodeBlockTitle>

                        <div className="flex items-center gap-1.5">
                          <Badge
                            variant="outline"
                            className="h-5 rounded-sm border-paper/15 px-1.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-300"
                          >
                            {chunk.language}
                          </Badge>
                          <Badge
                            variant="outline"
                            title={`sha256: ${chunk.fileHash}`}
                            className="h-5 rounded-sm border-paper/10 px-1.5 font-mono text-[9.5px] text-ink-500"
                          >
                            {chunk.fileHash.slice(0, 8)}
                          </Badge>
                        </div>

                        <CodeBlockActions>
                          <CodeBlockCopyButton value={chunk.content} />
                        </CodeBlockActions>
                      </CodeBlockHeader>

                      <CodeBlockContent
                        lineNumbers
                        startLine={chunk.startLine}
                        className="max-h-72 text-xs leading-5 text-ink-200"
                      >
                        {chunk.content}
                      </CodeBlockContent>
                    </CodeBlock>
                  ))
                )}
              </div>

              {total > PAGE_LIMIT ? (
                <div className="flex items-center justify-between border-t border-paper/10 bg-ink-950/60 px-4 py-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={offset === 0 || loading}
                    onClick={() =>
                      setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))
                    }
                  >
                    <ChevronLeft className="size-3.5" />
                    Previous
                  </Button>
                  <span className="font-mono text-[11px] text-ink-400">
                    Page {Math.floor(offset / PAGE_LIMIT) + 1} of{" "}
                    {Math.ceil(total / PAGE_LIMIT)}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={offset + PAGE_LIMIT >= total || loading}
                    onClick={() => setOffset((prev) => prev + PAGE_LIMIT)}
                  >
                    Next
                    <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
