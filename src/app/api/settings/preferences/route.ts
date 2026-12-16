import { NextResponse } from "next/server";
import {
  currentUserId,
  jsonError,
  jsonOk,
  readJsonObject,
  unauthorizedResponse,
} from "@/lib/credentials/http";
import { logCredentialEvent } from "@/lib/credentials/log";
import { getAiPreferencesRepository } from "@/lib/credentials/preferences-repository";
import {
  EmbeddingProviderSwitchError,
  getAiPreferences,
  saveAiPreferences,
} from "@/lib/credentials/preferences-service";
import { CredentialValidationError } from "@/lib/credentials/service";
import { getRepoStore } from "@/lib/repos/repository";

export const dynamic = "force-dynamic";

export async function GET() {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  try {
    const preferences = await getAiPreferences(
      getAiPreferencesRepository(),
      userId,
    );
    return jsonOk({ preferences });
  } catch {
    logCredentialEvent("preferences.load_failed");
    return jsonError("Could not load AI preferences.", 500);
  }
}

export async function PUT(request: Request) {
  const userId = await currentUserId();
  if (!userId) {
    return unauthorizedResponse();
  }

  const body = await readJsonObject(request);
  if (!body) {
    return jsonError("Request body must be a JSON object.", 400);
  }

  try {
    const preferences = await saveAiPreferences(
      getAiPreferencesRepository(),
      userId,
      {
        llmProvider: body.llmProvider,
        llmModel: body.llmModel,
        embeddingProvider: body.embeddingProvider,
        embeddingModel: body.embeddingModel,
      },
      { repoStore: getRepoStore() },
    );
    return jsonOk({ preferences });
  } catch (error) {
    if (error instanceof EmbeddingProviderSwitchError) {
      return NextResponse.json(
        {
          error: error.message,
          conflictingRepos: error.conflictingRepos,
        },
        { status: 409, headers: { "cache-control": "no-store" } },
      );
    }
    if (error instanceof CredentialValidationError) {
      return jsonError(error.message, 400);
    }
    logCredentialEvent("preferences.save_failed");
    return jsonError("Could not save AI preferences.", 500);
  }
}
