"use client";

import { useState } from "react";
import {
  AlertCircle,
  Box,
  CheckCircle2,
  CircleDashed,
  Copy,
  Database,
  KeyRound,
  LoaderCircle,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { ProviderIcon } from "@/components/brand/provider-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { PublicAiPreferences } from "@/lib/credentials/preferences-service";
import {
  EMBEDDING_MODELS_BY_PROVIDER,
  EMBEDDING_PROVIDERS,
  LLM_PROVIDERS,
  PROVIDER_CATALOG,
  credentialSlotForEmbeddingProvider,
  getDefaultModelForProvider,
  getEmbeddingSpec,
  getModelsForProvider,
  type CredentialProvider,
  type CredentialStatus,
  type EmbeddingProvider,
  type LlmProvider,
} from "@/lib/credentials/providers";
import type { PublicCredential } from "@/lib/credentials/service";
import { cn } from "@/lib/utils";

export type LockedEmbeddingRepo = {
  id: string;
  fullName: string;
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string | null;
};

type CredentialMap = Partial<Record<CredentialProvider, PublicCredential>>;

type Feedback = {
  kind: "success" | "error" | "info";
  message: string;
};

const statusCopy: Record<CredentialStatus | "missing", string> = {
  valid: "VALID",
  invalid: "INVALID",
  unvalidated: "NOT TESTED",
  missing: "NOT STORED",
};

const statusStyles: Record<
  CredentialStatus | "missing",
  { tone: string; dot: string; icon: LucideIcon }
> = {
  valid: {
    tone: "border-signal-400/40 bg-signal-400/10 text-signal-400",
    dot: "bg-signal-400",
    icon: CheckCircle2,
  },
  invalid: {
    tone: "border-coral/40 bg-coral/10 text-coral",
    dot: "bg-coral",
    icon: AlertCircle,
  },
  unvalidated: {
    tone: "border-amber/40 bg-amber/10 text-amber",
    dot: "bg-amber",
    icon: CircleDashed,
  },
  missing: {
    tone: "border-paper/10 bg-ink-850 text-ink-500",
    dot: "bg-ink-600",
    icon: KeyRound,
  },
};

const feedbackStyles: Record<Feedback["kind"], string> = {
  success: "text-signal-400",
  error: "text-coral",
  info: "text-ink-300",
};

const feedbackIcons: Partial<Record<Feedback["kind"], LucideIcon>> = {
  success: CheckCircle2,
  error: AlertCircle,
};

function StatusChip({ status }: { status?: CredentialStatus }) {
  const resolved = status ?? "missing";
  const { tone, icon: Icon } = statusStyles[resolved];

  return (
    <span
      className={`inline-flex items-center gap-1.5 border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.12em] ${tone}`}
    >
      <Icon className="size-3" />
      {statusCopy[resolved]}
    </span>
  );
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "unknown";
  }
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

async function sendJson<T>(
  input: string,
  init: RequestInit,
): Promise<T> {
  const response = await fetch(input, {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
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

function StoredKeyRow({
  label,
  credential,
  vaultConfigured,
  busy,
  onTest,
  onRemove,
}: {
  label: string;
  credential: PublicCredential;
  vaultConfigured: boolean;
  busy: string | null;
  onTest: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 border border-paper/10 bg-ink-950 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="mono-label text-[11px] text-ink-500">
          {credential.status === "valid" ? "Validated key" : "Stored key"}
        </p>
        <p className="mt-1 truncate font-mono text-xs tracking-[0.08em] text-paper-50">
          {credential.maskedKey}
        </p>
        {credential.lastValidatedAt ? (
          <p className="mt-1 font-mono text-[10px] text-ink-500">
            Last checked {formatTimestamp(credential.lastValidatedAt)}
          </p>
        ) : (
          <p className="mt-1 font-mono text-[10px] text-ink-500">
            Not validated yet
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={onTest}
          disabled={busy !== null || !vaultConfigured}
        >
          {busy === "testing" ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <Zap />
          )}
          Test connection
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={`Remove ${label} key`}
          className="text-coral hover:bg-coral/10 hover:text-coral"
          onClick={onRemove}
          disabled={busy !== null}
        >
          {busy === "removing" ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <Trash2 />
          )}
        </Button>
      </div>
    </div>
  );
}

function FeedbackLine({ feedback }: { feedback: Feedback | null }) {
  if (!feedback) return null;
  const FeedbackIcon = feedbackIcons[feedback.kind];

  return (
    <p
      role={feedback.kind === "error" ? "alert" : "status"}
      className={`flex items-start gap-2 font-mono text-[13px] leading-relaxed ${feedbackStyles[feedback.kind]}`}
    >
      {FeedbackIcon ? (
        <FeedbackIcon className="mt-0.5 size-3.5 shrink-0" />
      ) : null}
      {feedback.message}
    </p>
  );
}

function LlmCapabilityCard({
  credentials,
  preferences,
  vaultConfigured,
  onSaved,
  onRemoved,
  onPreferencesSaved,
}: {
  credentials: CredentialMap;
  preferences: PublicAiPreferences;
  vaultConfigured: boolean;
  onSaved: (credential: PublicCredential) => void;
  onRemoved: (provider: CredentialProvider) => void;
  onPreferencesSaved: (preferences: PublicAiPreferences) => void;
}) {
  const [selectedProvider, setSelectedProvider] = useState<LlmProvider>(
    preferences.llmProvider,
  );
  const [selectedModels, setSelectedModels] = useState<
    Record<LlmProvider, string>
  >(() => ({
    openai:
      preferences.llmProvider === "openai"
        ? preferences.llmModel
        : getDefaultModelForProvider("openai"),
    anthropic:
      preferences.llmProvider === "anthropic"
        ? preferences.llmModel
        : getDefaultModelForProvider("anthropic"),
    google:
      preferences.llmProvider === "google"
        ? preferences.llmModel
        : getDefaultModelForProvider("google"),
  }));
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<
    "saving" | "testing" | "removing" | "preferences" | null
  >(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const definition = PROVIDER_CATALOG[selectedProvider];
  const credential = credentials[selectedProvider];
  const models = getModelsForProvider(selectedProvider);
  const currentModel = selectedModels[selectedProvider];
  const selectedModelOption =
    models.find((option) => option.id === currentModel) ?? models[0];
  const isActiveProvider = preferences.llmProvider === selectedProvider;
  const hasOtherLlmKey = LLM_PROVIDERS.some(
    (item) => item !== selectedProvider && Boolean(credentials[item]),
  );

  async function persistPreferences(provider: LlmProvider, model: string) {
    setBusy("preferences");
    setFeedback(null);
    try {
      const data = await sendJson<{ preferences: PublicAiPreferences }>(
        "/api/settings/preferences",
        {
          method: "PUT",
          body: JSON.stringify({ llmProvider: provider, llmModel: model }),
        },
      );
      onPreferencesSaved(data.preferences);
      setFeedback({
        kind: "success",
        message: `Active review agent set to ${PROVIDER_CATALOG[provider].label} (${model}).`,
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save AI provider preference.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleModelChange(nextModel: string) {
    setSelectedModels((prev) => ({ ...prev, [selectedProvider]: nextModel }));
    if (isActiveProvider) {
      await persistPreferences(selectedProvider, nextModel);
    }
  }

  async function handleSaveKey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setBusy("saving");
    setFeedback(null);
    try {
      const data = await sendJson<{ credential: PublicCredential }>(
        "/api/settings/credentials",
        {
          method: "POST",
          body: JSON.stringify({ provider: selectedProvider, apiKey }),
        },
      );
      setApiKey("");
      onSaved(data.credential);

      // Auto-select this provider if it's the user's first stored LLM key.
      if (!hasOtherLlmKey && !isActiveProvider) {
        const prefData = await sendJson<{ preferences: PublicAiPreferences }>(
          "/api/settings/preferences",
          {
            method: "PUT",
            body: JSON.stringify({
              llmProvider: selectedProvider,
              llmModel: currentModel,
            }),
          },
        );
        onPreferencesSaved(prefData.preferences);
      }

      setFeedback({
        kind: "info",
        message:
          "Key encrypted and stored. Run Test connection to confirm it works.",
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save this credential.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleTestKey() {
    if (busy) return;

    setBusy("testing");
    setFeedback(null);
    try {
      const data = await sendJson<{
        valid: boolean;
        message: string;
        credential: PublicCredential;
      }>(`/api/settings/credentials/${selectedProvider}/test`, {
        method: "POST",
      });
      onSaved(data.credential);
      setFeedback({
        kind: data.valid ? "success" : "error",
        message: data.message,
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not test this credential.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleRemoveKey() {
    if (busy) return;

    setBusy("removing");
    setFeedback(null);
    try {
      await sendJson<{ removed: boolean }>(
        `/api/settings/credentials/${selectedProvider}`,
        { method: "DELETE" },
      );
      onRemoved(selectedProvider);
      setApiKey("");
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not remove this credential.",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="rounded-lg border border-paper/10 bg-ink-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-paper/10 p-5">
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center border border-paper/10 bg-ink-850">
            <ProviderIcon provider={selectedProvider} className="size-4" />
          </span>
          <div>
            <p className="mono-label text-[10px] text-signal-400">
              [ 01 · AI Review &amp; Fix Agent ]
            </p>
            <h3 className="mt-1 text-sm font-medium text-paper-50">
              LLM Provider &amp; Model
            </h3>
            <p className="mt-1 max-w-lg text-xs leading-relaxed text-ink-400">
              Choose the active LLM provider and curated tool-calling model used
              for PR reviews and E2B self-correction loops.
            </p>
          </div>
        </div>
        <StatusChip status={credential?.status} />
      </div>

      <div className="space-y-5 p-5">
        {/* Provider selector tabs with per-provider stored status dots */}
        <div className="space-y-2">
          <Label className="mono-label text-[11px] tracking-[0.14em] text-ink-400">
            Provider
          </Label>
          <div
            role="tablist"
            aria-label="Select AI provider"
            className="grid grid-cols-1 gap-2 sm:grid-cols-3"
          >
            {LLM_PROVIDERS.map((providerId) => {
              const def = PROVIDER_CATALOG[providerId];
              const stored = credentials[providerId];
              const dotClass = statusStyles[stored?.status ?? "missing"].dot;
              const selected = selectedProvider === providerId;
              const active = preferences.llmProvider === providerId;

              return (
                <button
                  key={providerId}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setSelectedProvider(providerId);
                    setApiKey("");
                    setFeedback(null);
                  }}
                  className={cn(
                    "flex items-center justify-between gap-2 border px-3 py-2.5 text-left transition-colors",
                    selected
                      ? "border-signal-400/50 bg-ink-800 text-paper-50"
                      : "border-paper/10 bg-ink-950 text-ink-300 hover:border-paper/20 hover:text-paper-50",
                  )}
                >
                  <span className="flex items-center gap-2 text-xs font-medium">
                    <ProviderIcon provider={providerId} className="size-3.5" />
                    <span>{def.label}</span>
                    <span
                      className={cn("size-1.5 shrink-0 rounded-full", dotClass)}
                      aria-hidden="true"
                    />
                  </span>
                  {active ? (
                    <Badge
                      variant="outline"
                      className="h-5 rounded-sm border-signal-400/40 bg-signal-400/10 px-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-signal-400"
                    >
                      Active
                    </Badge>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Curated model selector + activate button */}
        <div className="flex flex-col gap-3 border border-paper/10 bg-ink-950 p-3.5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label
              htmlFor={`model-${selectedProvider}`}
              className="mono-label text-[11px] tracking-[0.14em] text-ink-400"
            >
              {definition.label} model
            </Label>
            <Select
              value={currentModel}
              disabled={busy !== null}
              onValueChange={(value) => {
                if (value) {
                  void handleModelChange(value);
                }
              }}
            >
              <SelectTrigger
                id={`model-${selectedProvider}`}
                aria-label={`${definition.label} model`}
                className="h-9 w-full rounded-md border-paper/15 bg-ink-950 px-3 text-xs text-paper-50 hover:bg-ink-900"
              >
                <SelectValue>
                  {selectedModelOption
                    ? `${selectedModelOption.label} — ${selectedModelOption.note}`
                    : currentModel}
                </SelectValue>
              </SelectTrigger>
              <SelectContent className="rounded-md border border-paper/15 bg-ink-900 text-paper-50">
                {models.map((option) => (
                  <SelectItem
                    key={option.id}
                    value={option.id}
                    className="rounded-sm text-xs text-paper-50 focus:bg-ink-800 focus:text-paper-50"
                  >
                    <span className="font-medium">{option.label}</span>
                    <span className="font-mono text-[11px] text-ink-400">
                      — {option.note}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="shrink-0">
            {isActiveProvider ? (
              <span className="inline-flex h-8 items-center gap-1.5 border border-signal-400/35 bg-signal-400/10 px-3 font-mono text-[10px] uppercase tracking-[0.12em] text-signal-400">
                <CheckCircle2 className="size-3.5" />
                Active for reviews
              </span>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  persistPreferences(selectedProvider, currentModel)
                }
              >
                {busy === "preferences" ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : null}
                Use {definition.label}
              </Button>
            )}
          </div>
        </div>

        {credential ? (
          <StoredKeyRow
            label={definition.label}
            credential={credential}
            vaultConfigured={vaultConfigured}
            busy={busy}
            onTest={handleTestKey}
            onRemove={handleRemoveKey}
          />
        ) : null}

        <form onSubmit={handleSaveKey} className="space-y-2">
          <Label
            htmlFor={`credential-${selectedProvider}`}
            className="mono-label text-[11px] tracking-[0.14em] text-ink-400"
          >
            {definition.keyLabel}
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={`credential-${selectedProvider}`}
              name="apiKey"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={definition.placeholder}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              disabled={busy !== null || !vaultConfigured}
              className="h-10 rounded-md border-paper/15 bg-ink-950 px-3 font-mono text-xs text-paper-50 placeholder:text-ink-500 focus-visible:border-signal-400/60 focus-visible:ring-2 focus-visible:ring-signal-400/60"
            />
            <Button
              type="submit"
              size="sm"
              className="h-10 shrink-0 rounded-none bg-signal-400 px-5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-950 hover:bg-signal-500"
              disabled={busy !== null || !vaultConfigured || !apiKey.trim()}
            >
              {busy === "saving" ? (
                <LoaderCircle className="animate-spin" />
              ) : null}
              {credential ? "Replace key" : "Store key"}
            </Button>
          </div>
        </form>

        <FeedbackLine feedback={feedback} />
      </div>
    </article>
  );
}

function EmbeddingsCapabilityCard({
  credentials,
  preferences,
  lockedRepos,
  vaultConfigured,
  onSaved,
  onRemoved,
  onPreferencesSaved,
  onRepoReindexed,
}: {
  credentials: CredentialMap;
  preferences: PublicAiPreferences;
  lockedRepos: LockedEmbeddingRepo[];
  vaultConfigured: boolean;
  onSaved: (credential: PublicCredential) => void;
  onRemoved: (provider: CredentialProvider) => void;
  onPreferencesSaved: (preferences: PublicAiPreferences) => void;
  onRepoReindexed: (repoId: string, provider: EmbeddingProvider, model: string) => void;
}) {
  const [selectedProvider, setSelectedProvider] = useState<EmbeddingProvider>(
    preferences.embeddingProvider,
  );
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<
    "saving" | "testing" | "removing" | "reusing" | "preferences" | "reindexing" | null
  >(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const spec = getEmbeddingSpec(selectedProvider);
  const activeSpec = getEmbeddingSpec(preferences.embeddingProvider);
  const slot = credentialSlotForEmbeddingProvider(selectedProvider);
  const slotDefinition = PROVIDER_CATALOG[slot];
  const credential = credentials[slot];
  const isActiveProvider = preferences.embeddingProvider === selectedProvider;
  const conflictingRepos = lockedRepos.filter(
    (repo) => repo.embeddingProvider !== selectedProvider,
  );
  const canReuseOpenAi =
    selectedProvider === "openai" &&
    Boolean(credentials.openai) &&
    !credentials.embeddings;

  async function persistEmbeddingPreference(nextProvider: EmbeddingProvider) {
    setBusy("preferences");
    setFeedback(null);
    try {
      const data = await sendJson<{ preferences: PublicAiPreferences }>(
        "/api/settings/preferences",
        {
          method: "PUT",
          body: JSON.stringify({ embeddingProvider: nextProvider }),
        },
      );
      onPreferencesSaved(data.preferences);
      const nextSpec = getEmbeddingSpec(nextProvider);
      setFeedback({
        kind: "success",
        message: `Active embeddings provider set to ${nextSpec.providerLabel} (${nextSpec.model}).`,
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save embeddings preference.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleReindexAndSwitch() {
    if (busy || conflictingRepos.length === 0) return;
    setBusy("reindexing");
    setFeedback(null);

    try {
      for (const repo of conflictingRepos) {
        await sendJson(`/api/repos/${repo.id}/index`, {
          method: "POST",
          body: JSON.stringify({
            force: true,
            embeddingProvider: selectedProvider,
          }),
        });
        onRepoReindexed(repo.id, selectedProvider, spec.model);
      }

      const data = await sendJson<{ preferences: PublicAiPreferences }>(
        "/api/settings/preferences",
        {
          method: "PUT",
          body: JSON.stringify({ embeddingProvider: selectedProvider }),
        },
      );
      onPreferencesSaved(data.preferences);
      setFeedback({
        kind: "success",
        message: `Re-indexed ${conflictingRepos.length} ${conflictingRepos.length === 1 ? "repository" : "repositories"} and switched embeddings to ${spec.providerLabel} (${spec.model}).`,
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not re-index repositories to switch embedding providers.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveKey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setBusy("saving");
    setFeedback(null);
    try {
      const data = await sendJson<{ credential: PublicCredential }>(
        "/api/settings/credentials",
        {
          method: "POST",
          body: JSON.stringify({ provider: slot, apiKey }),
        },
      );
      setApiKey("");
      onSaved(data.credential);
      setFeedback({
        kind: "info",
        message:
          "Key encrypted and stored. Run Test connection to confirm it works.",
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save this credential.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleReuseOpenAi() {
    if (busy) return;
    setBusy("reusing");
    setFeedback(null);
    try {
      const data = await sendJson<{ credential: PublicCredential }>(
        "/api/settings/credentials/embeddings/reuse-openai",
        { method: "POST" },
      );
      onSaved(data.credential);
      setFeedback({
        kind: "info",
        message:
          "Stored OpenAI key copied into Embeddings. Run Test connection to confirm.",
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not reuse OpenAI key for embeddings.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleTestKey() {
    if (busy) return;
    setBusy("testing");
    setFeedback(null);
    try {
      const data = await sendJson<{
        valid: boolean;
        message: string;
        credential: PublicCredential;
      }>(`/api/settings/credentials/${slot}/test`, { method: "POST" });
      onSaved(data.credential);
      setFeedback({
        kind: data.valid ? "success" : "error",
        message: data.message,
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not test this credential.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleRemoveKey() {
    if (busy) return;
    setBusy("removing");
    setFeedback(null);
    try {
      await sendJson<{ removed: boolean }>(
        `/api/settings/credentials/${slot}`,
        { method: "DELETE" },
      );
      onRemoved(slot);
      setApiKey("");
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not remove this credential.",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="rounded-lg border border-paper/10 bg-ink-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-paper/10 p-5">
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center border border-paper/10 bg-ink-850 text-signal-400">
            <Database className="size-4" />
          </span>
          <div>
            <p className="mono-label text-[10px] text-signal-400">
              [ 02 · Codebase Retrieval ]
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-medium text-paper-50">Embeddings</h3>
              <Badge
                variant="outline"
                className="h-5 rounded-sm border-paper/15 bg-ink-950 px-2 font-mono text-[9.5px] uppercase tracking-[0.1em] text-ink-300"
              >
                {activeSpec.providerLabel} · {activeSpec.model} ·{" "}
                {activeSpec.dimensions}d
              </Badge>
            </div>
            <p className="mt-1 max-w-lg text-xs leading-relaxed text-ink-400">
              Generates 1536-dim vectors stored in pgvector for hybrid RRF
              search. Locked per indexed repository so vector spaces never mix.
            </p>
          </div>
        </div>
        <StatusChip status={credential?.status} />
      </div>

      <div className="space-y-4 p-5">
        <div className="space-y-2">
          <Label className="mono-label text-[11px] tracking-[0.14em] text-ink-400">
            Embeddings provider
          </Label>
          <div
            role="tablist"
            aria-label="Select embeddings provider"
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {EMBEDDING_PROVIDERS.map((providerId) => {
              const entry = EMBEDDING_MODELS_BY_PROVIDER[providerId];
              const entrySlot = credentialSlotForEmbeddingProvider(providerId);
              const stored = credentials[entrySlot];
              const dotClass = statusStyles[stored?.status ?? "missing"].dot;
              const selected = selectedProvider === providerId;
              const active = preferences.embeddingProvider === providerId;

              return (
                <button
                  key={providerId}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setSelectedProvider(providerId);
                    setApiKey("");
                    setFeedback(null);
                  }}
                  className={cn(
                    "flex items-center justify-between gap-2 border px-3 py-2.5 text-left transition-colors",
                    selected
                      ? "border-signal-400/50 bg-ink-800 text-paper-50"
                      : "border-paper/10 bg-ink-950 text-ink-300 hover:border-paper/20 hover:text-paper-50",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2 text-xs font-medium">
                    <ProviderIcon
                      provider={providerId}
                      className="size-3.5 shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="block truncate">
                        {entry.providerLabel}
                      </span>
                      <span className="block truncate font-mono text-[10px] font-normal text-ink-400">
                        {entry.model}
                      </span>
                    </span>
                    <span
                      className={cn("size-1.5 shrink-0 rounded-full", dotClass)}
                      aria-hidden="true"
                    />
                  </span>
                  {active ? (
                    <Badge
                      variant="outline"
                      className="h-5 rounded-sm border-signal-400/40 bg-signal-400/10 px-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-signal-400"
                    >
                      Active
                    </Badge>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-3 border border-paper/10 bg-ink-950 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-mono text-xs text-paper-50">{spec.model}</p>
            <p className="mt-0.5 font-mono text-[11px] text-ink-400">
              {spec.note}
            </p>
          </div>

          <div className="shrink-0">
            {isActiveProvider ? (
              <span className="inline-flex h-8 items-center gap-1.5 border border-signal-400/35 bg-signal-400/10 px-3 font-mono text-[10px] uppercase tracking-[0.12em] text-signal-400">
                <CheckCircle2 className="size-3.5" />
                Active for retrieval
              </span>
            ) : conflictingRepos.length === 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void persistEmbeddingPreference(selectedProvider)}
              >
                {busy === "preferences" ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : null}
                Use {spec.providerLabel}
              </Button>
            ) : null}
          </div>
        </div>

        {!isActiveProvider && conflictingRepos.length > 0 ? (
          <div className="space-y-3 border border-amber/35 bg-amber/10 p-3.5 text-xs">
            <div className="flex items-start gap-2 text-amber">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <div className="space-y-1">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em]">
                  Re-index required before switching
                </p>
                <p className="leading-relaxed text-ink-200">
                  {conflictingRepos.map((repo) => repo.fullName).join(", ")}{" "}
                  {conflictingRepos.length === 1 ? "is" : "are"} indexed in
                  another vector space. Explicit full re-indexing prevents mixed
                  vectors in <code className="font-mono">code_chunks</code>.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pl-6">
              <Button
                type="button"
                size="xs"
                disabled={busy !== null || !credential}
                onClick={() => void handleReindexAndSwitch()}
              >
                {busy === "reindexing" ? (
                  <LoaderCircle className="size-3 animate-spin" />
                ) : null}
                Re-index &amp; switch to {spec.providerLabel}
              </Button>
              {!credential ? (
                <span className="font-mono text-[11px] text-amber">
                  Store a {slotDefinition.label} key below first.
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {selectedProvider === "google" ? (
          <p className="font-mono text-[11px] text-ink-400">
            Uses your Google AI Studio key (shared with the Google AI slot in
            Card 01).
          </p>
        ) : null}

        {credential ? (
          <StoredKeyRow
            label={slotDefinition.label}
            credential={credential}
            vaultConfigured={vaultConfigured}
            busy={busy}
            onTest={handleTestKey}
            onRemove={handleRemoveKey}
          />
        ) : null}

        {canReuseOpenAi ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border border-paper/10 bg-ink-950 px-3.5 py-2.5">
            <p className="text-xs text-ink-300">
              You already have an OpenAI key stored above. Reuse it for{" "}
              <span className="font-mono text-paper-50">{spec.model}</span>?
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy !== null || !vaultConfigured}
              onClick={handleReuseOpenAi}
            >
              {busy === "reusing" ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Copy />
              )}
              Reuse OpenAI key
            </Button>
          </div>
        ) : null}

        <form onSubmit={handleSaveKey} className="space-y-2">
          <Label
            htmlFor={`credential-embed-${selectedProvider}`}
            className="mono-label text-[11px] tracking-[0.14em] text-ink-400"
          >
            {selectedProvider === "google"
              ? "Google AI Studio key"
              : slotDefinition.keyLabel}
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={`credential-embed-${selectedProvider}`}
              name="apiKey"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={slotDefinition.placeholder}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              disabled={busy !== null || !vaultConfigured}
              className="h-10 rounded-md border-paper/15 bg-ink-950 px-3 font-mono text-xs text-paper-50 placeholder:text-ink-500 focus-visible:border-signal-400/60 focus-visible:ring-2 focus-visible:ring-signal-400/60"
            />
            <Button
              type="submit"
              size="sm"
              className="h-10 shrink-0 rounded-none bg-signal-400 px-5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-950 hover:bg-signal-500"
              disabled={busy !== null || !vaultConfigured || !apiKey.trim()}
            >
              {busy === "saving" ? (
                <LoaderCircle className="animate-spin" />
              ) : null}
              {credential ? "Replace key" : "Store key"}
            </Button>
          </div>
        </form>

        <FeedbackLine feedback={feedback} />
      </div>
    </article>
  );
}

function SingleCredentialCard({
  indexLabel,
  title,
  icon: Icon,
  provider,
  credential,
  vaultConfigured,
  metadataBadge,
  onSaved,
  onRemoved,
}: {
  indexLabel: string;
  title: string;
  icon: LucideIcon;
  provider: CredentialProvider;
  credential?: PublicCredential;
  vaultConfigured: boolean;
  metadataBadge?: string;
  onSaved: (credential: PublicCredential) => void;
  onRemoved: (provider: CredentialProvider) => void;
}) {
  const definition = PROVIDER_CATALOG[provider];
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<
    "saving" | "testing" | "removing" | null
  >(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const inputId = `credential-${provider}`;

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setBusy("saving");
    setFeedback(null);
    try {
      const data = await sendJson<{ credential: PublicCredential }>(
        "/api/settings/credentials",
        {
          method: "POST",
          body: JSON.stringify({ provider, apiKey }),
        },
      );
      setApiKey("");
      onSaved(data.credential);
      setFeedback({
        kind: "info",
        message:
          "Key encrypted and stored. Run Test connection to confirm it works.",
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save this credential.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleTest() {
    if (busy) return;

    setBusy("testing");
    setFeedback(null);
    try {
      const data = await sendJson<{
        valid: boolean;
        message: string;
        credential: PublicCredential;
      }>(`/api/settings/credentials/${provider}/test`, { method: "POST" });
      onSaved(data.credential);
      setFeedback({
        kind: data.valid ? "success" : "error",
        message: data.message,
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not test this credential.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleRemove() {
    if (busy) return;

    setBusy("removing");
    setFeedback(null);
    try {
      await sendJson<{ removed: boolean }>(
        `/api/settings/credentials/${provider}`,
        { method: "DELETE" },
      );
      onRemoved(provider);
      setApiKey("");
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not remove this credential.",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="rounded-lg border border-paper/10 bg-ink-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-paper/10 p-5">
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center border border-paper/10 bg-ink-850 text-signal-400">
            <Icon className="size-4" />
          </span>
          <div>
            <p className="mono-label text-[10px] text-signal-400">
              {indexLabel}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-medium text-paper-50">{title}</h3>
              {metadataBadge ? (
                <Badge
                  variant="outline"
                  className="h-5 rounded-sm border-paper/15 bg-ink-950 px-2 font-mono text-[9.5px] uppercase tracking-[0.1em] text-ink-300"
                >
                  {metadataBadge}
                </Badge>
              ) : null}
            </div>
            <p className="mt-1 max-w-lg text-xs leading-relaxed text-ink-400">
              {definition.description}
            </p>
          </div>
        </div>
        <StatusChip status={credential?.status} />
      </div>

      <div className="space-y-4 p-5">
        {credential ? (
          <StoredKeyRow
            label={definition.label}
            credential={credential}
            vaultConfigured={vaultConfigured}
            busy={busy}
            onTest={handleTest}
            onRemove={handleRemove}
          />
        ) : null}

        <form onSubmit={handleSave} className="space-y-2">
          <Label
            htmlFor={inputId}
            className="mono-label text-[11px] tracking-[0.14em] text-ink-400"
          >
            {definition.keyLabel}
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={inputId}
              name="apiKey"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={definition.placeholder}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              disabled={busy !== null || !vaultConfigured}
              className="h-10 rounded-md border-paper/15 bg-ink-950 px-3 font-mono text-xs text-paper-50 placeholder:text-ink-500 focus-visible:border-signal-400/60 focus-visible:ring-2 focus-visible:ring-signal-400/60"
            />
            <Button
              type="submit"
              size="sm"
              className="h-10 shrink-0 rounded-none bg-signal-400 px-5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-950 hover:bg-signal-500"
              disabled={busy !== null || !vaultConfigured || !apiKey.trim()}
            >
              {busy === "saving" ? (
                <LoaderCircle className="animate-spin" />
              ) : null}
              {credential ? "Replace key" : "Store key"}
            </Button>
          </div>
        </form>

        <FeedbackLine feedback={feedback} />
      </div>
    </article>
  );
}

export function CredentialVault({
  initialCredentials,
  initialPreferences,
  initialLockedRepos = [],
  vaultConfigured,
}: {
  initialCredentials: PublicCredential[];
  initialPreferences: PublicAiPreferences;
  initialLockedRepos?: LockedEmbeddingRepo[];
  vaultConfigured: boolean;
}) {
  const [credentials, setCredentials] = useState<CredentialMap>(() =>
    Object.fromEntries(
      initialCredentials.map((credential) => [credential.provider, credential]),
    ),
  );
  const [preferences, setPreferences] =
    useState<PublicAiPreferences>(initialPreferences);
  const [lockedRepos, setLockedRepos] =
    useState<LockedEmbeddingRepo[]>(initialLockedRepos);

  function handleSaved(credential: PublicCredential) {
    setCredentials((current) => ({
      ...current,
      [credential.provider]: credential,
    }));
  }

  function handleRemoved(provider: CredentialProvider) {
    setCredentials((current) => {
      const next = { ...current };
      delete next[provider];
      return next;
    });
  }

  function handleRepoReindexed(
    repoId: string,
    provider: EmbeddingProvider,
    model: string,
  ) {
    setLockedRepos((current) =>
      current.map((repo) =>
        repo.id === repoId
          ? { ...repo, embeddingProvider: provider, embeddingModel: model }
          : repo,
      ),
    );
  }

  const activeEmbeddingSlot = credentialSlotForEmbeddingProvider(
    preferences.embeddingProvider,
  );
  const readySlots = [
    Boolean(credentials[preferences.llmProvider]),
    Boolean(credentials[activeEmbeddingSlot]),
    Boolean(credentials.e2b),
  ].filter(Boolean).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-paper/10 pb-5">
        <div>
          <p className="mono-label text-[10px] text-signal-400">
            [ BYOK · Credentials vault ]
          </p>
          <h2 className="mt-2 text-xl font-semibold tracking-[-0.03em] text-paper-50">
            Bring your own keys
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink-400">
            Keys are encrypted with AES-256-GCM before they touch the database.
            The server decrypts them only to make provider calls — they are
            never returned to the browser or written to logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 border border-paper/10 bg-ink-900 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-300">
            <ProviderIcon
              provider={preferences.llmProvider}
              className="size-3.5"
            />
            {PROVIDER_CATALOG[preferences.llmProvider].label} ·{" "}
            {preferences.llmModel}
          </span>
          <span className="border border-paper/10 bg-ink-900 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
            {readySlots}/3 ready
          </span>
        </div>
      </div>

      {vaultConfigured ? (
        <p className="border border-paper/10 bg-ink-900 px-4 py-3 font-mono text-[11px] leading-relaxed text-ink-400">
          Demo Mode falls back to platform keys only when you have not stored a
          key for a provider.
        </p>
      ) : (
        <div
          role="alert"
          className="flex items-start gap-2 border border-coral/35 bg-coral/10 px-4 py-3 font-mono text-[13px] leading-relaxed text-coral"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Credential storage is disabled. Set{" "}
            <code className="text-coral">CREDENTIALS_ENCRYPTION_KEY</code> in
            your environment and restart the server to enable the vault.
          </span>
        </div>
      )}

      <div className="space-y-4">
        <LlmCapabilityCard
          credentials={credentials}
          preferences={preferences}
          vaultConfigured={vaultConfigured}
          onSaved={handleSaved}
          onRemoved={handleRemoved}
          onPreferencesSaved={setPreferences}
        />

        <EmbeddingsCapabilityCard
          credentials={credentials}
          preferences={preferences}
          lockedRepos={lockedRepos}
          vaultConfigured={vaultConfigured}
          onSaved={handleSaved}
          onRemoved={handleRemoved}
          onPreferencesSaved={setPreferences}
          onRepoReindexed={handleRepoReindexed}
        />

        <SingleCredentialCard
          indexLabel="[ 03 · Verification Runtime ]"
          title="E2B Sandbox"
          icon={Box}
          provider="e2b"
          credential={credentials.e2b}
          vaultConfigured={vaultConfigured}
          onSaved={handleSaved}
          onRemoved={handleRemoved}
        />
      </div>
    </div>
  );
}
