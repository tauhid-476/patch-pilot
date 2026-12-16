import { and, eq } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { userCredentials } from "@/db/schema";
import type { CredentialProvider, CredentialStatus } from "./types";

export type CredentialRecord = {
  provider: CredentialProvider;
  encryptedValue: string;
  fingerprint: string;
  hint: string | null;
  status: CredentialStatus;
  lastValidatedAt: Date | null;
  updatedAt: Date;
};

export type UpsertCredentialInput = {
  provider: CredentialProvider;
  encryptedValue: string;
  fingerprint: string;
  hint: string | null;
  status: CredentialStatus;
  lastValidatedAt?: Date | null;
};

export type CredentialRepository = {
  list(userId: string): Promise<CredentialRecord[]>;
  find(
    userId: string,
    provider: CredentialProvider,
  ): Promise<CredentialRecord | null>;
  upsert(
    userId: string,
    input: UpsertCredentialInput,
  ): Promise<CredentialRecord>;
  setStatus(
    userId: string,
    provider: CredentialProvider,
    status: CredentialStatus,
    lastValidatedAt: Date,
  ): Promise<CredentialRecord | null>;
  remove(userId: string, provider: CredentialProvider): Promise<boolean>;
};

const recordColumns = {
  provider: userCredentials.provider,
  encryptedValue: userCredentials.encryptedValue,
  fingerprint: userCredentials.fingerprint,
  hint: userCredentials.hint,
  status: userCredentials.status,
  lastValidatedAt: userCredentials.lastValidatedAt,
  updatedAt: userCredentials.updatedAt,
};

function userProviderWhere(
  userId: string,
  provider: CredentialProvider,
) {
  return and(
    eq(userCredentials.userId, userId),
    eq(userCredentials.provider, provider),
  );
}

export function createDrizzleCredentialRepository(
  db: Database,
): CredentialRepository {
  return {
    async list(userId) {
      return db
        .select(recordColumns)
        .from(userCredentials)
        .where(eq(userCredentials.userId, userId));
    },

    async find(userId, provider) {
      const [record] = await db
        .select(recordColumns)
        .from(userCredentials)
        .where(userProviderWhere(userId, provider))
        .limit(1);

      return record ?? null;
    },

    async upsert(userId, input) {
      const now = new Date();
      const [record] = await db
        .insert(userCredentials)
        .values({
          userId,
          provider: input.provider,
          encryptedValue: input.encryptedValue,
          fingerprint: input.fingerprint,
          hint: input.hint,
          status: input.status,
          lastValidatedAt: input.lastValidatedAt ?? null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [userCredentials.userId, userCredentials.provider],
          set: {
            encryptedValue: input.encryptedValue,
            fingerprint: input.fingerprint,
            hint: input.hint,
            status: input.status,
            lastValidatedAt: input.lastValidatedAt ?? null,
            updatedAt: now,
          },
        })
        .returning(recordColumns);

      if (!record) {
        throw new Error("Failed to store credential");
      }

      return record;
    },

    async setStatus(userId, provider, status, lastValidatedAt) {
      const [record] = await db
        .update(userCredentials)
        .set({ status, lastValidatedAt, updatedAt: new Date() })
        .where(userProviderWhere(userId, provider))
        .returning(recordColumns);

      return record ?? null;
    },

    async remove(userId, provider) {
      const removed = await db
        .delete(userCredentials)
        .where(userProviderWhere(userId, provider))
        .returning({ id: userCredentials.id });

      return removed.length > 0;
    },
  };
}

export function getCredentialRepository(): CredentialRepository {
  return createDrizzleCredentialRepository(getDb());
}
