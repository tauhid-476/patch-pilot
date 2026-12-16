import { eq } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { userAiPreferences } from "@/db/schema";
import type { EmbeddingProvider, LlmProvider } from "./types";

export type AiPreferencesRecord = {
  llmProvider: LlmProvider;
  llmModel: string;
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string;
  updatedAt: Date;
};

export type UpsertAiPreferencesInput = {
  llmProvider: LlmProvider;
  llmModel: string;
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string;
};

export type AiPreferencesRepository = {
  find(userId: string): Promise<AiPreferencesRecord | null>;
  upsert(
    userId: string,
    input: UpsertAiPreferencesInput,
  ): Promise<AiPreferencesRecord>;
};

const recordColumns = {
  llmProvider: userAiPreferences.llmProvider,
  llmModel: userAiPreferences.llmModel,
  embeddingProvider: userAiPreferences.embeddingProvider,
  embeddingModel: userAiPreferences.embeddingModel,
  updatedAt: userAiPreferences.updatedAt,
};

export function createDrizzleAiPreferencesRepository(
  db: Database,
): AiPreferencesRepository {
  return {
    async find(userId) {
      const [record] = await db
        .select(recordColumns)
        .from(userAiPreferences)
        .where(eq(userAiPreferences.userId, userId))
        .limit(1);

      return record ?? null;
    },

    async upsert(userId, input) {
      const now = new Date();
      const [record] = await db
        .insert(userAiPreferences)
        .values({
          userId,
          llmProvider: input.llmProvider,
          llmModel: input.llmModel,
          embeddingProvider: input.embeddingProvider,
          embeddingModel: input.embeddingModel,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [userAiPreferences.userId],
          set: {
            llmProvider: input.llmProvider,
            llmModel: input.llmModel,
            embeddingProvider: input.embeddingProvider,
            embeddingModel: input.embeddingModel,
            updatedAt: now,
          },
        })
        .returning(recordColumns);

      if (!record) {
        throw new Error("Failed to store AI preferences");
      }

      return record;
    },
  };
}

export function getAiPreferencesRepository(): AiPreferencesRepository {
  return createDrizzleAiPreferencesRepository(getDb());
}
