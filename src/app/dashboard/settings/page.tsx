import type { Metadata } from "next";
import { AlertCircle, KeyRound, Shield, SlidersHorizontal } from "lucide-react";
import { SectionLabel } from "@/components/brand/blueprint";
import {
  CredentialVault,
  type LockedEmbeddingRepo,
} from "@/components/settings/credential-vault";
import { logCredentialEvent } from "@/lib/credentials/log";
import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import {
  defaultAiPreferences,
  getAiPreferences,
  type PublicAiPreferences,
} from "@/lib/credentials/preferences-service";
import { getCredentialRepository } from "@/lib/credentials/repository";
import {
  isCredentialVaultConfigured,
  listCredentials,
  type PublicCredential,
} from "@/lib/credentials/service";
import { getRepoStore } from "@/lib/repos/repository";
import { listConnectedRepositories } from "@/lib/repos/service";
import { requireServerSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Settings",
  description: "Manage encrypted BYOK provider credentials for PatchPilot.",
};

const settingsNav = [
  {
    label: "Credentials",
    description: "BYOK provider keys",
    icon: KeyRound,
    active: true,
  },
  {
    label: "Workspace",
    description: "Defaults and limits",
    icon: SlidersHorizontal,
    active: false,
  },
  {
    label: "Security",
    description: "Sessions and audit",
    icon: Shield,
    active: false,
  },
] as const;

export default async function SettingsPage() {
  const session = await requireServerSession();

  let credentials: PublicCredential[] = [];
  let preferences: PublicAiPreferences = defaultAiPreferences();
  let lockedRepos: LockedEmbeddingRepo[] = [];
  let loadError: string | null = null;

  try {
    const [credList, prefRecord, repos] = await Promise.all([
      listCredentials(getCredentialRepository(), session.user.id),
      getAiPreferences(getAiPreferencesRepository(), session.user.id),
      listConnectedRepositories(getRepoStore(), session.user.id),
    ]);
    credentials = credList;
    preferences = prefRecord;
    lockedRepos = repos
      .filter((repo) => repo.embeddingProvider !== null)
      .map((repo) => ({
        id: repo.id,
        fullName: repo.fullName,
        embeddingProvider: repo.embeddingProvider!,
        embeddingModel: repo.embeddingModel,
      }));
  } catch {
    logCredentialEvent("credentials.settings_load_failed");
    loadError =
      "Stored credentials could not be loaded. The vault is unchanged; retry after checking the database connection.";
  }

  return (
    <div className="flex flex-col gap-8 lg:min-h-0 lg:flex-1 lg:overflow-hidden">
      <div className="shrink-0 border-b border-paper/10 pb-6">
        <SectionLabel className="text-signal-400">Settings</SectionLabel>
        <h1 className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-paper-50 sm:text-3xl">
          Settings
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-400">
          PatchPilot runs on your keys. Store them once, validate them with a
          live call, and revoke them at any time.
        </p>
      </div>

      <div className="grid gap-6 lg:min-h-0 lg:flex-1 lg:grid-cols-[200px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <aside
          aria-label="Settings sections"
          className="lg:min-h-0 lg:overflow-y-auto"
        >
          <p className="mono-label px-2 text-[9.5px] text-ink-500">
            [ Settings ]
          </p>
          <nav className="mt-3 space-y-1">
            {settingsNav.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  aria-current={item.active ? "page" : undefined}
                  aria-disabled={item.active ? undefined : "true"}
                  className={
                    item.active
                      ? "relative rounded-lg border border-paper/10 bg-ink-900 px-3 py-2.5 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-signal-400"
                      : "cursor-not-allowed px-3 py-2.5 text-ink-500"
                  }
                >
                  <span className="flex items-center gap-2.5 text-sm">
                    <Icon
                      className={
                        item.active ? "size-4 text-signal-400" : "size-4"
                      }
                    />
                    {item.label}
                  </span>
                  <span className="mt-1 block pl-[26px] font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-500">
                    {item.description}
                  </span>
                </div>
              );
            })}
          </nav>
        </aside>

        <section className="min-w-0 lg:min-h-0 lg:overflow-y-auto lg:pr-2 lg:pb-2">
          {loadError ? (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 border border-coral/35 bg-coral/10 px-4 py-3 font-mono text-[13px] leading-relaxed text-coral"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{loadError}</span>
            </div>
          ) : null}

          <CredentialVault
            initialCredentials={credentials}
            initialPreferences={preferences}
            initialLockedRepos={lockedRepos}
            vaultConfigured={isCredentialVaultConfigured()}
          />
        </section>
      </div>
    </div>
  );
}
