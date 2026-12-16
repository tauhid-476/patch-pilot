"use client";

import { useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Braces,
  LoaderCircle,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import { CornerMarks } from "@/components/brand/blueprint";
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
import {
  getEmbeddingSpec,
  type EmbeddingProvider,
} from "@/lib/credentials/providers";
import type { PublicRepository } from "@/lib/repos/service";
import type {
  HybridSearchResponse,
  HybridSearchResult,
} from "@/lib/search/hybrid";
import { cn } from "@/lib/utils";

const SEARCH_LANGUAGES = [
  "all",
  "typescript",
  "tsx",
  "javascript",
  "python",
  "markdown",
  "json",
  "text",
] as const;

export type HybridSearchPanelProps = {
  repositories: PublicRepository[];
  selectedRepoId: string | null;
  onSelectRepo: (repoId: string) => void;
  onTriggerIndex: (
    repo: PublicRepository,
    options?: { force?: boolean; embeddingProvider?: EmbeddingProvider },
  ) => Promise<void>;
  indexingRepoId: string | null;
  activeWorkspaceEmbeddingProvider?: EmbeddingProvider;
};

type SearchState = {
  repoId: string | null;
  query: string;
  emptyIndex: boolean;
  embeddingProvider: EmbeddingProvider | null;
  embeddingModel: string | null;
  results: HybridSearchResult[];
  hasSearched: boolean;
};

const INITIAL_SEARCH_STATE: SearchState = {
  repoId: null,
  query: "",
  emptyIndex: false,
  embeddingProvider: null,
  embeddingModel: null,
  results: [],
  hasSearched: false,
};

export function HybridSearchPanel({
  repositories,
  selectedRepoId,
  onSelectRepo,
  onTriggerIndex,
  indexingRepoId,
  activeWorkspaceEmbeddingProvider = "openai",
}: HybridSearchPanelProps) {
  const selectedRepo =
    repositories.find((repo) => repo.id === selectedRepoId) ??
    repositories[0] ??
    null;

  const [queryInput, setQueryInput] = useState("");
  const [languageFilter, setLanguageFilter] = useState<string>("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchState, setSearchState] =
    useState<SearchState>(INITIAL_SEARCH_STATE);

  if (!selectedRepo) {
    return null;
  }

  const isIndexing =
    indexingRepoId === selectedRepo.id || selectedRepo.status === "indexing";
  const repoSpec = selectedRepo.embeddingProvider
    ? getEmbeddingSpec(selectedRepo.embeddingProvider)
    : null;
  const workspaceSpec = getEmbeddingSpec(activeWorkspaceEmbeddingProvider);
  const hasProviderMismatch = Boolean(
    selectedRepo.embeddingProvider &&
      selectedRepo.embeddingProvider !== activeWorkspaceEmbeddingProvider,
  );
  const activeResults =
    searchState.repoId === selectedRepo.id ? searchState : INITIAL_SEARCH_STATE;
  const isKeyError = Boolean(
    error &&
      (error.toLowerCase().includes("key") ||
        error.toLowerCase().includes("settings") ||
        error.toLowerCase().includes("re-index")),
  );

  async function runSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRepo || loading) return;

    const trimmed = queryInput.trim();
    if (!trimmed) {
      setError("Enter a search query to run hybrid search.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/repos/${selectedRepo.id}/search`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          query: trimmed,
          limit: 10,
          language: languageFilter !== "all" ? languageFilter : undefined,
        }),
      });

      const data = (await response.json().catch(() => null)) as
        | (HybridSearchResponse & { error?: string })
        | null;

      if (!response.ok || !data) {
        throw new Error(
          data?.error ?? "Could not run hybrid search. Retry in a moment.",
        );
      }

      setSearchState({
        repoId: selectedRepo.id,
        query: data.query,
        emptyIndex: data.emptyIndex,
        embeddingProvider: data.embeddingProvider,
        embeddingModel: data.embeddingModel,
        results: data.results,
        hasSearched: true,
      });
    } catch (searchError) {
      setError(
        searchError instanceof Error
          ? searchError.message
          : "Could not run hybrid search.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      id="hybrid-search"
      aria-labelledby="hybrid-search-heading"
      className="space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mono-label text-[10px] text-agent">
            [ Hybrid Search ]
          </p>
          <h2
            id="hybrid-search-heading"
            className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper-50"
          >
            Codebase search
          </h2>
          <p className="mt-0.5 text-xs text-ink-400">
            Fuses <code className="font-mono text-ink-200">pgvector</code>{" "}
            cosine similarity and Postgres{" "}
            <code className="font-mono text-ink-200">ts_rank</code> via
            Reciprocal Rank Fusion (RRF).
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
                aria-label="Select repository to search"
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
            className={cn(
              "h-7 rounded-sm px-2.5 font-mono text-[10px] uppercase tracking-[0.12em]",
              repoSpec
                ? "border-agent/35 bg-agent/10 text-agent"
                : "border-paper/15 bg-ink-900 text-ink-400",
            )}
          >
            {repoSpec
              ? `${repoSpec.providerLabel} · ${selectedRepo.embeddingModel ?? repoSpec.model} · 1536d`
              : "Not embedded"}
          </Badge>
        </div>
      </div>

      {hasProviderMismatch && repoSpec ? (
        <Alert className="border-amber/35 bg-amber/10 text-amber">
          <AlertCircle className="size-4" />
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
            Vector space locked to {repoSpec.providerLabel}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-xs leading-relaxed text-ink-200">
            <span>
              Workspace embeddings are set to {workspaceSpec.providerLabel} (
              {workspaceSpec.model}), while {selectedRepo.fullName} is indexed
              with {repoSpec.providerLabel} ({repoSpec.model}). Re-index
              explicitly to switch vector spaces.
            </span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={isIndexing}
              onClick={() =>
                void onTriggerIndex(selectedRepo, {
                  force: true,
                  embeddingProvider: activeWorkspaceEmbeddingProvider,
                })
              }
            >
              <RefreshCw
                className={cn("size-3", isIndexing && "animate-spin")}
              />
              Re-index with {workspaceSpec.providerLabel}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {selectedRepo.chunkCount === 0 ? (
        <Empty className="relative rounded-lg border border-dashed border-paper/15 bg-blueprint-dark px-6 py-10">
          <CornerMarks />
          <EmptyHeader>
            <EmptyMedia
              variant="icon"
              className="size-10 rounded-none border border-paper/15 bg-ink-900 text-agent"
            >
              <Sparkles className="size-5" />
            </EmptyMedia>
            <EmptyTitle className="text-base font-medium text-paper-50">
              Index {selectedRepo.fullName} to enable hybrid search
            </EmptyTitle>
            <EmptyDescription className="text-sm text-ink-400">
              No chunks are indexed yet. Index the repository to generate
              1536-dim pgvector embeddings and Postgres full-text vectors.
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
          <form
            onSubmit={runSearch}
            className="flex flex-col gap-2.5 border-b border-paper/10 bg-ink-950/60 p-3 sm:flex-row sm:items-center"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-ink-500" />
              <Input
                type="search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search codebase by concept, function, or error message..."
                aria-label="Hybrid codebase search query"
                className="h-9 border-paper/15 bg-ink-950 pl-9 font-mono text-xs text-paper-50 placeholder:text-ink-500"
              />
            </div>

            <Select
              value={languageFilter}
              onValueChange={(value) => {
                if (value) setLanguageFilter(value);
              }}
            >
              <SelectTrigger
                aria-label="Filter search by language"
                size="sm"
                className="h-9 min-w-36 rounded-md border-paper/15 bg-ink-950 font-mono text-xs text-paper-50"
              >
                <SelectValue>
                  {languageFilter === "all" ? "All languages" : languageFilter}
                </SelectValue>
              </SelectTrigger>
              <SelectContent className="rounded-md border border-paper/15 bg-ink-900 text-paper-50">
                {SEARCH_LANGUAGES.map((lang) => (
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

            <Button
              type="submit"
              size="sm"
              disabled={loading || !queryInput.trim()}
              className="h-9 shrink-0 px-4"
            >
              {loading ? (
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : (
                <Search className="size-3.5" />
              )}
              {loading ? "Searching..." : "Search"}
            </Button>
          </form>

          {error ? (
            <div className="p-4">
              <Alert
                variant="destructive"
                className="border-coral/35 bg-coral/10 text-coral"
              >
                <AlertCircle className="size-4" />
                <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
                  Search unavailable
                </AlertTitle>
                <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-xs leading-relaxed text-ink-200">
                  <span>{error}</span>
                  {isKeyError ? (
                    <a
                      href="/dashboard/settings"
                      className={buttonVariants({
                        variant: "outline",
                        size: "xs",
                      })}
                    >
                      Configure key in Settings
                      <ArrowRight className="size-3" />
                    </a>
                  ) : null}
                </AlertDescription>
              </Alert>
            </div>
          ) : null}

          <div className="p-4">
            {loading ? (
              <div className="flex items-center gap-2 py-8 font-mono text-xs text-ink-400">
                <LoaderCircle className="size-4 animate-spin text-signal-400" />
                Embedding query &amp; fusing vector + full-text ranks...
              </div>
            ) : !activeResults.hasSearched ? (
              <div className="flex items-center justify-between gap-3 py-4 font-mono text-xs text-ink-400">
                <span className="flex items-center gap-2">
                  <Braces className="size-3.5 text-agent" />
                  Ready to search {selectedRepo.chunkCount}{" "}
                  {selectedRepo.chunkCount === 1 ? "chunk" : "chunks"} in{" "}
                  {selectedRepo.fullName}.
                </span>
                <span className="hidden text-[11px] text-ink-500 sm:inline">
                  RRF (k=60) · cosine + ts_rank
                </span>
              </div>
            ) : activeResults.results.length === 0 ? (
              <p className="py-8 text-center font-mono text-xs text-ink-400">
                No matching chunks found for &ldquo;{activeResults.query}&rdquo;.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink-400">
                  <span>
                    {activeResults.results.length} fused{" "}
                    {activeResults.results.length === 1 ? "result" : "results"}{" "}
                    for &ldquo;{activeResults.query}&rdquo;
                  </span>
                  {activeResults.embeddingModel ? (
                    <span className="text-ink-500">
                      model: {activeResults.embeddingModel}
                    </span>
                  ) : null}
                </div>

                <div className="max-h-[520px] space-y-3 overflow-y-auto pr-1">
                  {activeResults.results.map((result, idx) => (
                    <CodeBlock
                      key={result.chunk.id}
                      size="sm"
                      className="rounded-md border border-paper/10 bg-ink-950"
                    >
                      <CodeBlockHeader className="flex-wrap justify-between border-b border-paper/10 pb-2 pr-10">
                        <CodeBlockTitle className="flex flex-wrap items-center gap-2 font-mono text-xs">
                          <Badge
                            variant="outline"
                            className="h-5 rounded-sm border-agent/40 bg-agent/10 px-1.5 font-mono text-[10px] text-agent"
                          >
                            #{idx + 1}
                          </Badge>
                          {result.chunk.symbolName ? (
                            <span className="font-semibold text-signal-400">
                              {result.chunk.symbolName}
                            </span>
                          ) : (
                            <Badge
                              variant="outline"
                              className="h-5 rounded-sm border-paper/15 px-1.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-400"
                            >
                              line window
                            </Badge>
                          )}
                          <span className="truncate text-ink-200">
                            {result.chunk.filePath}
                          </span>
                          <span className="text-ink-500">
                            L{result.chunk.startLine}–L{result.chunk.endLine}
                          </span>
                        </CodeBlockTitle>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant="outline"
                            className="h-5 rounded-sm border-signal-400/35 bg-signal-400/10 px-1.5 font-mono text-[9.5px] text-signal-400"
                          >
                            RRF {result.rrfScore.toFixed(4)}
                          </Badge>
                          {result.vectorRank !== null ? (
                            <Badge
                              variant="outline"
                              className="h-5 rounded-sm border-agent/35 bg-agent/10 px-1.5 font-mono text-[9.5px] text-agent"
                            >
                              vec #{result.vectorRank} (
                              {(result.cosineSimilarity ?? 0).toFixed(2)})
                            </Badge>
                          ) : null}
                          {result.ftsRank !== null ? (
                            <Badge
                              variant="outline"
                              className="h-5 rounded-sm border-paper/15 bg-ink-900 px-1.5 font-mono text-[9.5px] text-ink-300"
                            >
                              fts #{result.ftsRank} (
                              {(result.ftsScore ?? 0).toFixed(2)})
                            </Badge>
                          ) : null}
                          <Badge
                            variant="outline"
                            className="h-5 rounded-sm border-paper/15 px-1.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-400"
                          >
                            {result.chunk.language}
                          </Badge>
                        </div>

                        <CodeBlockActions>
                          <CodeBlockCopyButton value={result.chunk.content} />
                        </CodeBlockActions>
                      </CodeBlockHeader>

                      <CodeBlockContent
                        lineNumbers
                        startLine={result.chunk.startLine}
                        className="max-h-72 text-xs leading-5 text-ink-200"
                      >
                        {result.chunk.content}
                      </CodeBlockContent>
                    </CodeBlock>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
