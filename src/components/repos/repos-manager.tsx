"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  Braces,
  CheckCircle2,
  CircleDashed,
  ExternalLink,
  FolderGit2,
  GitBranch,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { CornerMarks, SectionLabel } from "@/components/brand/blueprint";
import { ChunkBrowser } from "@/components/repos/chunk-browser";
import { HybridSearchPanel } from "@/components/repos/hybrid-search-panel";
import { SandboxSmokeTestPanel } from "@/components/repos/sandbox-smoke-test-panel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { RepositoryStatus } from "@/db/schema";
import type { EmbeddingProvider } from "@/lib/credentials/providers";
import type { RepoChunksResponse } from "@/lib/indexing/service";
import type {
  AccessibleRepository,
  PublicInstallation,
  PublicRepository,
} from "@/lib/repos/service";
import { cn } from "@/lib/utils";

export type InstallBanner = {
  kind: "success" | "error" | "info";
  title: string;
  message: string;
};

export type ReposManagerProps = {
  initialRepositories: PublicRepository[];
  initialInstallations: PublicInstallation[];
  initialInstallationId: number | null;
  initialAccessibleRepos?: AccessibleRepository[];
  initialAccessibleError?: string | null;
  initialChunks?: RepoChunksResponse | null;
  activeWorkspaceEmbeddingProvider?: EmbeddingProvider;
  hasE2bCredential?: boolean;
  githubAppConfigured: boolean;
  loadError?: string | null;
  installBanner?: InstallBanner | null;
};

const statusConfig: Record<
  RepositoryStatus,
  { label: string; className: string; icon: LucideIcon }
> = {
  pending: {
    label: "PENDING",
    className: "border-amber/40 bg-amber/10 text-amber",
    icon: CircleDashed,
  },
  indexing: {
    label: "INDEXING",
    className: "border-agent/40 bg-agent/10 text-agent",
    icon: LoaderCircle,
  },
  indexed: {
    label: "INDEXED",
    className: "border-signal-400/40 bg-signal-400/10 text-signal-400",
    icon: CheckCircle2,
  },
  failed: {
    label: "FAILED",
    className: "border-coral/40 bg-coral/10 text-coral",
    icon: AlertCircle,
  },
};

function RepoStatusBadge({ status }: { status: RepositoryStatus }) {
  const config = statusConfig[status] ?? statusConfig.pending;
  const Icon = config.icon;

  return (
    <Badge
      variant="outline"
      className={cn(
        "h-6 rounded-sm px-2 font-mono text-[10px] uppercase tracking-[0.12em]",
        config.className,
      )}
    >
      <Icon className={cn("size-3", status === "indexing" && "animate-spin")} />
      {config.label}
    </Badge>
  );
}

function formatUtcTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "unknown";
  }
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

async function fetchJson<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const data: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      data &&
      typeof data === "object" &&
      "error" in data &&
      typeof data.error === "string"
        ? data.error
        : "The request failed. Retry in a moment.";
    throw new Error(message);
  }

  return data as T;
}

export function ReposManager({
  initialRepositories,
  initialInstallations,
  initialInstallationId,
  initialAccessibleRepos = [],
  initialAccessibleError = null,
  initialChunks = null,
  activeWorkspaceEmbeddingProvider = "openai",
  hasE2bCredential = true,
  githubAppConfigured,
  loadError = null,
  installBanner = null,
}: ReposManagerProps) {
  const [repositories, setRepositories] =
    useState<PublicRepository[]>(initialRepositories);
  const [installations, setInstallations] =
    useState<PublicInstallation[]>(initialInstallations);
  const [selectedInstallationId, setSelectedInstallationId] = useState<
    number | null
  >(initialInstallationId);
  const [accessibleRepos, setAccessibleRepos] = useState<
    AccessibleRepository[]
  >(initialAccessibleRepos);
  const [accessibleError, setAccessibleError] = useState<string | null>(
    initialAccessibleError,
  );
  const shouldAutoLoadInitial = Boolean(
    githubAppConfigured &&
      installBanner?.kind === "success" &&
      initialInstallationId &&
      initialAccessibleRepos.length === 0 &&
      !initialAccessibleError,
  );
  const [addDialogOpen, setAddDialogOpen] = useState(
    Boolean(githubAppConfigured && installBanner?.kind === "success"),
  );
  const [loadingAccessible, setLoadingAccessible] = useState(
    shouldAutoLoadInitial,
  );
  const [syncingInstallations, setSyncingInstallations] = useState(false);
  const [connectingRepoId, setConnectingRepoId] = useState<number | null>(null);
  const [indexingRepoId, setIndexingRepoId] = useState<string | null>(null);
  const [selectedBrowserRepoId, setSelectedBrowserRepoId] = useState<
    string | null
  >(
    initialChunks?.repository.id ??
      initialRepositories.find((repo) => repo.chunkCount > 0)?.id ??
      initialRepositories[0]?.id ??
      null,
  );
  const [chunkRefreshKey, setChunkRefreshKey] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [disconnectTarget, setDisconnectTarget] =
    useState<PublicRepository | null>(null);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);

  const selectedInstallation =
    installations.find(
      (item) => item.installationId === selectedInstallationId,
    ) ?? null;

  const filteredAccessibleRepos = accessibleRepos.filter((repo) => {
    const needle = filterQuery.trim().toLowerCase();
    if (!needle) return true;
    return (
      repo.fullName.toLowerCase().includes(needle) ||
      (repo.description?.toLowerCase().includes(needle) ?? false)
    );
  });

  async function loadAccessibleForInstallation(installationId: number) {
    setLoadingAccessible(true);
    setAccessibleError(null);
    setActionError(null);
    try {
      const data = await fetchJson<{
        installation: PublicInstallation;
        repositories: AccessibleRepository[];
      }>(`/api/github/installations/${installationId}/repositories`);
      setAccessibleRepos(data.repositories);
    } catch (error) {
      setAccessibleRepos([]);
      setAccessibleError(
        error instanceof Error
          ? error.message
          : "Could not load accessible repositories from GitHub.",
      );
    } finally {
      setLoadingAccessible(false);
    }
  }

  useEffect(() => {
    if (!shouldAutoLoadInitial || !initialInstallationId) {
      return;
    }

    const controller = new AbortController();
    fetchJson<{
      installation: PublicInstallation;
      repositories: AccessibleRepository[];
    }>(`/api/github/installations/${initialInstallationId}/repositories`, {
      signal: controller.signal,
    })
      .then((data) => {
        setAccessibleRepos(data.repositories);
        setLoadingAccessible(false);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setAccessibleRepos([]);
        setAccessibleError(
          error instanceof Error
            ? error.message
            : "Could not load accessible repositories from GitHub.",
        );
        setLoadingAccessible(false);
      });

    return () => controller.abort();
  }, [shouldAutoLoadInitial, initialInstallationId]);

  async function handleOpenAddDialog() {
    setActionError(null);
    setAddDialogOpen(true);

    if (
      githubAppConfigured &&
      selectedInstallationId &&
      accessibleRepos.length === 0 &&
      !loadingAccessible
    ) {
      await loadAccessibleForInstallation(selectedInstallationId);
    }
  }

  async function handleSyncInstallations() {
    if (syncingInstallations) return;
    setSyncingInstallations(true);
    setActionError(null);
    setAccessibleError(null);

    try {
      const data = await fetchJson<{
        configured: boolean;
        installations: PublicInstallation[];
        syncError: string | null;
      }>("/api/github/installations?sync=1");

      setInstallations(data.installations);
      if (data.syncError) {
        setActionError(data.syncError);
      }

      const nextId =
        data.installations.find(
          (item) => item.installationId === selectedInstallationId,
        )?.installationId ??
        data.installations[0]?.installationId ??
        null;
      setSelectedInstallationId(nextId);

      if (nextId) {
        await loadAccessibleForInstallation(nextId);
      } else {
        setAccessibleRepos([]);
      }
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Could not sync GitHub App installations.",
      );
    } finally {
      setSyncingInstallations(false);
    }
  }

  async function handleSelectInstallation(nextIdRaw: string) {
    const nextId = Number(nextIdRaw);
    if (!Number.isSafeInteger(nextId) || nextId <= 0) return;
    setSelectedInstallationId(nextId);
    await loadAccessibleForInstallation(nextId);
  }

  async function handleConnect(repo: AccessibleRepository) {
    if (!selectedInstallationId || connectingRepoId !== null) return;
    setConnectingRepoId(repo.id);
    setActionError(null);

    try {
      const data = await fetchJson<{
        repository: PublicRepository;
        indexingError?: string;
      }>("/api/repos", {
        method: "POST",
        body: JSON.stringify({
          installationId: selectedInstallationId,
          githubRepoId: repo.id,
        }),
      });

      setRepositories((prev) => [
        data.repository,
        ...prev.filter((item) => item.id !== data.repository.id),
      ]);
      setAccessibleRepos((prev) =>
        prev.map((item) =>
          item.id === repo.id
            ? {
                ...item,
                connected: true,
                connectedRepoId: data.repository.id,
              }
            : item,
        ),
      );
      setSelectedBrowserRepoId(data.repository.id);
      setChunkRefreshKey((k) => k + 1);
      if (data.indexingError) {
        setActionError(data.indexingError);
      }
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : `Could not connect ${repo.fullName}.`,
      );
    } finally {
      setConnectingRepoId(null);
    }
  }

  async function handleIndexRepo(
    repo: PublicRepository,
    options: { force?: boolean; embeddingProvider?: EmbeddingProvider } = {},
  ) {
    if (indexingRepoId) return;
    setIndexingRepoId(repo.id);
    setActionError(null);

    try {
      const data = await fetchJson<{ repository: PublicRepository }>(
        `/api/repos/${repo.id}/index`,
        {
          method: "POST",
          body: JSON.stringify({
            ...(options.force ? { force: true } : {}),
            ...(options.embeddingProvider
              ? { embeddingProvider: options.embeddingProvider }
              : {}),
          }),
        },
      );

      setRepositories((prev) =>
        prev.map((item) =>
          item.id === data.repository.id ? data.repository : item,
        ),
      );
      setSelectedBrowserRepoId(data.repository.id);
      setChunkRefreshKey((k) => k + 1);
    } catch (error) {
      if (!options.force) {
        setRepositories((prev) =>
          prev.map((item) =>
            item.id === repo.id ? { ...item, status: "failed" } : item,
          ),
        );
      }
      setActionError(
        error instanceof Error
          ? error.message
          : `Could not index ${repo.fullName}.`,
      );
    } finally {
      setIndexingRepoId(null);
    }
  }

  async function handleConfirmDisconnect() {
    if (!disconnectTarget || disconnectingId) return;
    const target = disconnectTarget;
    setDisconnectingId(target.id);
    setActionError(null);

    try {
      await fetchJson<{ removed: boolean }>(`/api/repos/${target.id}`, {
        method: "DELETE",
      });

      setRepositories((prev) => {
        const next = prev.filter((item) => item.id !== target.id);
        if (selectedBrowserRepoId === target.id) {
          setSelectedBrowserRepoId(next[0]?.id ?? null);
        }
        return next;
      });
      setAccessibleRepos((prev) =>
        prev.map((item) =>
          item.id === target.githubRepoId ||
          item.connectedRepoId === target.id
            ? { ...item, connected: false, connectedRepoId: null }
            : item,
        ),
      );
      setDisconnectTarget(null);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : `Could not disconnect ${target.fullName}.`,
      );
    } finally {
      setDisconnectingId(null);
    }
  }

  return (
    <div className="space-y-8">
      {/* Page header */}
      <div className="flex flex-col gap-4 border-b border-paper/10 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <SectionLabel className="text-signal-400">Repositories</SectionLabel>
          <h1 className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-paper-50 sm:text-3xl">
            Repositories
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-400">
            Connect GitHub repositories through the platform GitHub App for AST
            indexing and sandbox-verified PR reviews.
          </p>
        </div>

        {githubAppConfigured ? (
          <Button type="button" onClick={handleOpenAddDialog}>
            <Plus className="size-3.5" />
            Add repository
          </Button>
        ) : null}
      </div>

      {/* Status & error alerts */}
      {!githubAppConfigured ? (
        <Alert className="border-amber/35 bg-amber/10 text-amber">
          <AlertCircle className="size-4" />
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em] text-amber">
            Platform GitHub App not configured
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed text-ink-200">
            Deployers register one GitHub App for the platform. Set{" "}
            <code className="font-mono text-paper-50">GITHUB_APP_ID</code> and{" "}
            <code className="font-mono text-paper-50">
              GITHUB_APP_PRIVATE_KEY
            </code>{" "}
            on the server to enable installation and repository discovery.
          </AlertDescription>
        </Alert>
      ) : null}

      {installBanner ? (
        <Alert
          variant={installBanner.kind === "error" ? "destructive" : "default"}
          className={cn(
            installBanner.kind === "success" &&
              "border-signal-400/35 bg-signal-400/10 text-signal-400",
            installBanner.kind === "info" &&
              "border-agent/35 bg-agent/10 text-agent",
            installBanner.kind === "error" &&
              "border-coral/35 bg-coral/10 text-coral",
          )}
        >
          {installBanner.kind === "success" ? (
            <CheckCircle2 className="size-4" />
          ) : (
            <AlertCircle className="size-4" />
          )}
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
            {installBanner.title}
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed text-ink-200">
            {installBanner.message}
          </AlertDescription>
        </Alert>
      ) : null}

      {loadError ? (
        <Alert
          variant="destructive"
          className="border-coral/35 bg-coral/10 text-coral"
        >
          <AlertCircle className="size-4" />
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
            Failed to load repositories
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed text-ink-200">
            {loadError}
          </AlertDescription>
        </Alert>
      ) : null}

      {!addDialogOpen && accessibleError ? (
        <Alert
          variant="destructive"
          className="border-coral/35 bg-coral/10 text-coral"
        >
          <AlertCircle className="size-4" />
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
            Could not reach GitHub
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-xs leading-relaxed text-ink-200">
            <span>{accessibleError}</span>
            {selectedInstallationId ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() =>
                  loadAccessibleForInstallation(selectedInstallationId)
                }
              >
                Retry
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {!addDialogOpen && actionError ? (
        <Alert
          variant="destructive"
          className="border-coral/35 bg-coral/10 text-coral"
        >
          <AlertCircle className="size-4" />
          <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
            Action failed
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed text-ink-200">
            {actionError}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Connected repositories section */}
      <section aria-labelledby="connected-repos-heading" className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="mono-label text-[10px] text-ink-400">
              [ Connected ]
            </p>
            <h2
              id="connected-repos-heading"
              className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper-50"
            >
              Connected repositories
            </h2>
          </div>
          <span className="font-mono text-xs text-ink-400">
            {repositories.length}{" "}
            {repositories.length === 1 ? "repository" : "repositories"}
          </span>
        </div>

        {repositories.length === 0 ? (
          <Empty className="relative rounded-lg border border-dashed border-paper/15 bg-blueprint-dark px-6 py-12">
            <CornerMarks />
            <EmptyHeader>
              <EmptyMedia
                variant="icon"
                className="size-10 rounded-none border border-paper/15 bg-ink-900 text-signal-400"
              >
                <FolderGit2 className="size-5" />
              </EmptyMedia>
              <EmptyTitle className="text-base font-medium text-paper-50">
                No repositories connected yet
              </EmptyTitle>
              <EmptyDescription className="text-sm text-ink-400">
                {installations.length > 0
                  ? "Choose an accessible repository from your GitHub App installation to connect it."
                  : "Install the PatchPilot GitHub App to grant read access and connect a repository."}
              </EmptyDescription>
            </EmptyHeader>
            {githubAppConfigured ? (
              <EmptyContent>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  {installations.length > 0 ? (
                    <Button type="button" onClick={handleOpenAddDialog}>
                      <Plus className="size-3.5" />
                      Add repository
                    </Button>
                  ) : (
                    <a
                      href="/api/github/install"
                      className={buttonVariants({ variant: "default" })}
                    >
                      <Plus className="size-3.5" />
                      Install GitHub App
                    </a>
                  )}
                </div>
              </EmptyContent>
            ) : null}
          </Empty>
        ) : (
          <div className="overflow-hidden rounded-lg border border-paper/10 bg-ink-900">
            <Table>
              <TableHeader className="bg-ink-950/60">
                <TableRow className="border-paper/10 hover:bg-transparent">
                  <TableHead className="px-4 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    Repository
                  </TableHead>
                  <TableHead className="px-4 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    Default branch
                  </TableHead>
                  <TableHead className="px-4 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    Status
                  </TableHead>
                  <TableHead className="px-4 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    Chunks
                  </TableHead>
                  <TableHead className="px-4 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    Last indexed
                  </TableHead>
                  <TableHead className="px-4 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    Connected
                  </TableHead>
                  <TableHead className="px-4 text-right font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {repositories.map((repo) => {
                  const isIndexing =
                    indexingRepoId === repo.id || repo.status === "indexing";
                  const isBrowserSelected = selectedBrowserRepoId === repo.id;
                  return (
                    <TableRow
                      key={repo.id}
                      className="h-12 border-paper/10 hover:bg-ink-850"
                    >
                      <TableCell className="px-4 font-medium text-paper-50">
                        <div className="flex items-center gap-2">
                          <FolderGit2 className="size-4 shrink-0 text-signal-400" />
                          <span className="font-mono text-xs">
                            {repo.owner}/{repo.name}
                          </span>
                          {repo.isDemo ? (
                            <Badge
                              variant="outline"
                              className="h-5 rounded-sm border-signal-400/35 bg-signal-400/10 px-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-signal-400"
                            >
                              DEMO
                            </Badge>
                          ) : (
                            <a
                              href={`https://github.com/${repo.owner}/${repo.name}`}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open ${repo.owner}/${repo.name} on GitHub`}
                              className="text-ink-500 transition-colors hover:text-paper-50"
                            >
                              <ExternalLink className="size-3.5" />
                            </a>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="px-4">
                        <span className="inline-flex items-center gap-1.5 font-mono text-xs text-ink-300">
                          <GitBranch className="size-3 text-ink-500" />
                          {repo.defaultBranch}
                        </span>
                      </TableCell>
                      <TableCell className="px-4">
                        <RepoStatusBadge
                          status={isIndexing ? "indexing" : repo.status}
                        />
                      </TableCell>
                      <TableCell className="px-4">
                        <button
                          type="button"
                          onClick={() => setSelectedBrowserRepoId(repo.id)}
                          className={cn(
                            "inline-flex items-center gap-1.5 font-mono text-xs transition-colors hover:text-signal-400",
                            isBrowserSelected
                              ? "text-signal-400"
                              : "text-ink-200",
                          )}
                        >
                          <Braces className="size-3 text-ink-500" />
                          {repo.chunkCount}{" "}
                          {repo.chunkCount === 1 ? "chunk" : "chunks"}
                        </button>
                      </TableCell>
                      <TableCell className="px-4 font-mono text-xs text-ink-400">
                        {repo.lastIndexedCommit
                          ? repo.lastIndexedCommit.slice(0, 7)
                          : "Not indexed"}
                      </TableCell>
                      <TableCell className="px-4 font-mono text-xs text-ink-400">
                        {formatUtcTimestamp(repo.createdAt)}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            variant={isBrowserSelected ? "secondary" : "outline"}
                            size="xs"
                            onClick={() => setSelectedBrowserRepoId(repo.id)}
                          >
                            <Braces className="size-3" />
                            Inspect
                          </Button>
                          {githubAppConfigured || repo.isDemo ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={Boolean(indexingRepoId)}
                              onClick={() => void handleIndexRepo(repo)}
                            >
                              <RefreshCw
                                className={cn(
                                  "size-3",
                                  isIndexing && "animate-spin",
                                )}
                              />
                              {isIndexing
                                ? "Indexing..."
                                : repo.chunkCount > 0
                                  ? "Re-index"
                                  : "Index"}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="destructive"
                            size="xs"
                            onClick={() => setDisconnectTarget(repo)}
                          >
                            <Trash2 className="size-3" />
                            Disconnect
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      {repositories.length > 0 ? (
        <>
          <HybridSearchPanel
            repositories={repositories}
            selectedRepoId={selectedBrowserRepoId}
            onSelectRepo={setSelectedBrowserRepoId}
            onTriggerIndex={handleIndexRepo}
            indexingRepoId={indexingRepoId}
            activeWorkspaceEmbeddingProvider={activeWorkspaceEmbeddingProvider}
          />

          <SandboxSmokeTestPanel
            repositories={repositories}
            selectedRepoId={selectedBrowserRepoId}
            onSelectRepo={setSelectedBrowserRepoId}
            hasE2bCredential={hasE2bCredential}
          />

          <ChunkBrowser
            key={selectedBrowserRepoId ?? "none"}
            repositories={repositories}
            selectedRepoId={selectedBrowserRepoId}
            onSelectRepo={setSelectedBrowserRepoId}
            onTriggerIndex={handleIndexRepo}
            indexingRepoId={indexingRepoId}
            refreshKey={chunkRefreshKey}
            initialSnapshot={initialChunks}
          />
        </>
      ) : null}

      {/* Add repository modal */}
      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="gap-0 overflow-hidden rounded-lg border border-paper/15 bg-ink-900 p-0 text-paper-50 sm:max-w-2xl">
          <DialogHeader className="border-b border-paper/10 px-5 py-4 pr-12">
            <p className="mono-label text-[10px] text-signal-400">
              [ GitHub App ]
            </p>
            <DialogTitle className="text-base font-medium text-paper-50">
              Add repository
            </DialogTitle>
            <DialogDescription className="text-xs text-ink-400">
              {selectedInstallation
                ? `Accessible repositories for @${selectedInstallation.accountLogin} (${selectedInstallation.repositorySelection} repositories).`
                : "Install the PatchPilot GitHub App or sync an existing installation."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {installations.length > 1 ? (
                  <Select
                    value={
                      selectedInstallationId !== null
                        ? String(selectedInstallationId)
                        : ""
                    }
                    onValueChange={(value) => {
                      if (value) {
                        void handleSelectInstallation(value);
                      }
                    }}
                  >
                    <SelectTrigger
                      aria-label="Select GitHub App installation"
                      size="sm"
                      className="min-w-44 rounded-md border-paper/15 bg-ink-950 text-xs text-paper-50 hover:bg-ink-900"
                    >
                      <SelectValue>
                        {selectedInstallation
                          ? `@${selectedInstallation.accountLogin} (${selectedInstallation.accountType})`
                          : "Select installation"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="rounded-md border border-paper/15 bg-ink-900 text-paper-50">
                      {installations.map((inst) => (
                        <SelectItem
                          key={inst.installationId}
                          value={String(inst.installationId)}
                          className="rounded-sm text-xs text-paper-50 focus:bg-ink-800 focus:text-paper-50"
                        >
                          @{inst.accountLogin} ({inst.accountType})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : selectedInstallation ? (
                  <Badge
                    variant="outline"
                    className="h-7 rounded-sm border-paper/15 bg-ink-950 px-2.5 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-300"
                  >
                    @{selectedInstallation.accountLogin}
                  </Badge>
                ) : null}

                {selectedInstallationId ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      loadAccessibleForInstallation(selectedInstallationId)
                    }
                    disabled={loadingAccessible}
                  >
                    <RefreshCw
                      className={cn(
                        "size-3.5",
                        loadingAccessible && "animate-spin",
                      )}
                    />
                    Refresh
                  </Button>
                ) : null}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleSyncInstallations}
                  disabled={syncingInstallations}
                >
                  <RefreshCw
                    className={cn(
                      "size-3.5",
                      syncingInstallations && "animate-spin",
                    )}
                  />
                  {syncingInstallations ? "Syncing..." : "Sync"}
                </Button>
              </div>

              <a
                href="/api/github/install"
                className={buttonVariants({
                  variant: installations.length > 0 ? "outline" : "default",
                  size: "sm",
                })}
              >
                <Settings2 className="size-3.5" />
                {installations.length > 0
                  ? "Configure on GitHub"
                  : "Install GitHub App"}
              </a>
            </div>

            {actionError ? (
              <Alert
                variant="destructive"
                className="border-coral/35 bg-coral/10 text-coral"
              >
                <AlertCircle className="size-4" />
                <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
                  Action failed
                </AlertTitle>
                <AlertDescription className="text-xs leading-relaxed text-ink-200">
                  {actionError}
                </AlertDescription>
              </Alert>
            ) : null}

            {accessibleError ? (
              <Alert
                variant="destructive"
                className="border-coral/35 bg-coral/10 text-coral"
              >
                <AlertCircle className="size-4" />
                <AlertTitle className="font-mono text-xs uppercase tracking-[0.12em]">
                  Could not reach GitHub
                </AlertTitle>
                <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-xs leading-relaxed text-ink-200">
                  <span>{accessibleError}</span>
                  {selectedInstallationId ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        loadAccessibleForInstallation(selectedInstallationId)
                      }
                    >
                      Retry
                    </Button>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}

            {installations.length === 0 ? (
              <div className="border border-dashed border-paper/15 bg-ink-950 px-5 py-8 text-center">
                <p className="text-sm text-ink-200">
                  No GitHub App installation is linked to your account yet.
                </p>
                <p className="mt-1.5 text-xs text-ink-400">
                  Install the PatchPilot GitHub App to grant repository access,
                  or click Sync if you already installed it on your personal
                  account.
                </p>
              </div>
            ) : loadingAccessible ? (
              <div className="flex items-center gap-2.5 border border-paper/10 bg-ink-950 px-4 py-8 font-mono text-xs text-ink-300">
                <LoaderCircle className="size-4 animate-spin text-signal-400" />
                Loading accessible repositories from GitHub...
              </div>
            ) : !accessibleError && accessibleRepos.length === 0 ? (
              <div className="border border-dashed border-paper/15 bg-ink-950 px-4 py-8 text-center">
                <p className="text-sm text-ink-300">
                  No repositories are currently accessible on this installation.
                </p>
                <p className="mt-1 text-xs text-ink-500">
                  Grant access to one or more repositories on GitHub, then click
                  Refresh.
                </p>
              </div>
            ) : !accessibleError ? (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-ink-500" />
                  <Input
                    type="search"
                    value={filterQuery}
                    onChange={(event) => setFilterQuery(event.target.value)}
                    placeholder="Filter accessible repositories..."
                    aria-label="Filter accessible repositories"
                    className="h-9 border-paper/15 bg-ink-950 pl-9 font-mono text-xs text-paper-50 placeholder:text-ink-500"
                  />
                </div>

                {filteredAccessibleRepos.length === 0 ? (
                  <p className="py-6 text-center font-mono text-xs text-ink-400">
                    No accessible repositories match &ldquo;{filterQuery}
                    &rdquo;.
                  </p>
                ) : (
                  <div className="max-h-[52vh] divide-y divide-paper/10 overflow-y-auto border border-paper/10 bg-ink-950">
                    {filteredAccessibleRepos.map((repo) => (
                      <div
                        key={repo.id}
                        className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-mono text-xs font-medium text-paper-50">
                              {repo.fullName}
                            </span>
                            <Badge
                              variant="outline"
                              className="h-5 rounded-sm border-paper/15 px-1.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-400"
                            >
                              {repo.private ? "PRIVATE" : "PUBLIC"}
                            </Badge>
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-500">
                              <GitBranch className="size-3" />
                              {repo.defaultBranch}
                            </span>
                          </div>
                          {repo.description ? (
                            <p className="truncate text-xs text-ink-400">
                              {repo.description}
                            </p>
                          ) : null}
                        </div>

                        <div className="shrink-0">
                          {repo.connected ? (
                            <Badge
                              variant="outline"
                              className="h-7 rounded-sm border-signal-400/40 bg-signal-400/10 px-2.5 font-mono text-[10px] uppercase tracking-[0.12em] text-signal-400"
                            >
                              <CheckCircle2 className="size-3" />
                              Connected
                            </Badge>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              disabled={connectingRepoId !== null}
                              onClick={() => handleConnect(repo)}
                            >
                              {connectingRepoId === repo.id ? (
                                <LoaderCircle className="size-3.5 animate-spin" />
                              ) : (
                                <Plus className="size-3.5" />
                              )}
                              {connectingRepoId === repo.id
                                ? "Connecting..."
                                : "Connect"}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : null}
          </div>

          <DialogFooter className="m-0 rounded-none border-t border-paper/10 bg-ink-950 px-5 py-3">
            <DialogClose render={<Button variant="outline" size="sm" />}>
              Done
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Disconnect confirmation dialog */}
      <AlertDialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(open) => {
          if (!open && !disconnectingId) {
            setDisconnectTarget(null);
          }
        }}
      >
        <AlertDialogContent className="border border-paper/15 bg-ink-900 text-paper-50">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Disconnect {disconnectTarget?.fullName}?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-ink-400">
              This removes the repository from PatchPilot along with all indexed
              code chunks, PR reviews, and verification findings. Your GitHub
              repository will not be modified.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="border-paper/10 bg-ink-950">
            <AlertDialogCancel disabled={Boolean(disconnectingId)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={Boolean(disconnectingId)}
              onClick={handleConfirmDisconnect}
            >
              {disconnectingId ? "Disconnecting..." : "Disconnect"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
