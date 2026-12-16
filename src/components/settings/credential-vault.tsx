"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  CircleDashed,
  KeyRound,
  LoaderCircle,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CREDENTIAL_PROVIDERS,
  PROVIDER_CATALOG,
  type CredentialProvider,
  type CredentialStatus,
} from "@/lib/credentials/providers";
import type { PublicCredential } from "@/lib/credentials/service";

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
  { tone: string; icon: LucideIcon }
> = {
  valid: {
    tone: "border-signal-400/40 bg-signal-400/10 text-signal-400",
    icon: CheckCircle2,
  },
  invalid: {
    tone: "border-coral/40 bg-coral/10 text-coral",
    icon: AlertCircle,
  },
  unvalidated: {
    tone: "border-amber/40 bg-amber/10 text-amber",
    icon: CircleDashed,
  },
  missing: {
    tone: "border-paper/10 bg-ink-850 text-ink-500",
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

function CredentialCard({
  provider,
  credential,
  vaultConfigured,
  onSaved,
  onRemoved,
}: {
  provider: CredentialProvider;
  credential?: PublicCredential;
  vaultConfigured: boolean;
  onSaved: (credential: PublicCredential) => void;
  onRemoved: (provider: CredentialProvider) => void;
}) {
  const definition = PROVIDER_CATALOG[provider];
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<"saving" | "testing" | "removing" | null>(
    null,
  );
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const inputId = `credential-${provider}`;
  const FeedbackIcon = feedback ? feedbackIcons[feedback.kind] : undefined;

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
            <KeyRound className="size-4" />
          </span>
          <div>
            <h3 className="text-sm font-medium text-paper-50">
              {definition.label}
            </h3>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-ink-400">
              {definition.description}
            </p>
          </div>
        </div>
        <StatusChip status={credential?.status} />
      </div>

      <div className="space-y-4 p-5">
        {credential ? (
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
                onClick={handleTest}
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
                aria-label={`Remove ${definition.label} key`}
                className="text-coral hover:bg-coral/10 hover:text-coral"
                onClick={handleRemove}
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

        {feedback ? (
          <p
            role={feedback.kind === "error" ? "alert" : "status"}
            className={`flex items-start gap-2 font-mono text-[13px] leading-relaxed ${feedbackStyles[feedback.kind]}`}
          >
            {FeedbackIcon ? (
              <FeedbackIcon className="mt-0.5 size-3.5 shrink-0" />
            ) : null}
            {feedback.message}
          </p>
        ) : null}
      </div>
    </article>
  );
}

export function CredentialVault({
  initialCredentials,
  vaultConfigured,
}: {
  initialCredentials: PublicCredential[];
  vaultConfigured: boolean;
}) {
  const [credentials, setCredentials] = useState<CredentialMap>(() =>
    Object.fromEntries(
      initialCredentials.map((credential) => [credential.provider, credential]),
    ),
  );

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

  const storedCount = Object.keys(credentials).length;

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
        <span className="border border-paper/10 bg-ink-900 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-400">
          {storedCount}/{CREDENTIAL_PROVIDERS.length} stored
        </span>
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
        {CREDENTIAL_PROVIDERS.map((provider) => (
          <CredentialCard
            key={provider}
            provider={provider}
            credential={credentials[provider]}
            vaultConfigured={vaultConfigured}
            onSaved={handleSaved}
            onRemoved={handleRemoved}
          />
        ))}
      </div>
    </div>
  );
}
