import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  account,
  codeChunks,
  githubInstallations,
  prReviews,
  repositories,
  reviewFindings,
  session,
  user,
  userAiPreferences,
  userCredentials,
  verification,
  webhookDeliveries,
  demoRuns,
} from "./schema";

function columnNames(table: Parameters<typeof getTableConfig>[0]) {
  return getTableConfig(table).columns.map((column) => column.name);
}

describe("database schema", () => {
  it("defines the four normalized core tables", () => {
    expect(
      [repositories, codeChunks, prReviews, reviewFindings].map(
        (table) => getTableConfig(table).name,
      ),
    ).toEqual([
      "repositories",
      "code_chunks",
      "pr_reviews",
      "review_findings",
    ]);
  });

  it("has every repositories column from the spec", () => {
    expect(columnNames(repositories)).toEqual(
      expect.arrayContaining([
        "id",
        "user_id",
        "installation_id",
        "github_repo_id",
        "owner",
        "name",
        "default_branch",
        "last_indexed_commit",
        "embedding_provider",
        "embedding_model",
        "is_demo",
        "status",
        "created_at",
      ]),
    );
  });

  it("tracks demo_runs with user and time indexes for rate limiting", () => {
    const config = getTableConfig(demoRuns);
    expect(config.name).toBe("demo_runs");
    expect(columnNames(demoRuns)).toEqual(
      expect.arrayContaining(["id", "user_id", "review_id", "created_at"]),
    );
    expect(config.foreignKeys[0]?.onDelete).toBe("cascade");
  });

  it("tracks GitHub App installations per user with cascade delete", () => {
    const config = getTableConfig(githubInstallations);

    expect(config.name).toBe("github_installations");
    expect(columnNames(githubInstallations)).toEqual(
      expect.arrayContaining([
        "id",
        "user_id",
        "installation_id",
        "account_login",
        "account_type",
        "repository_selection",
        "created_at",
        "updated_at",
      ]),
    );

    expect(config.foreignKeys[0]?.onDelete).toBe("cascade");

    const uniqueIndex = config.indexes.find(
      (entry) =>
        entry.config.name === "github_installations_user_installation_unique",
    );
    expect(uniqueIndex?.config.unique).toBe(true);
  });

  it("stores code chunk embeddings as vector(1536) with HNSW cosine and GIN tsvector indexes", () => {
    const config = getTableConfig(codeChunks);
    const embedding = config.columns.find((column) => column.name === "embedding");
    const fts = config.columns.find((column) => column.name === "fts");

    expect(embedding?.getSQLType()).toBe("vector(1536)");
    expect(fts?.getSQLType()).toBe("tsvector");
    expect(fts?.generated).toBeDefined();

    const hnswIndex = config.indexes.find(
      (entry) => entry.config.name === "code_chunks_embedding_hnsw_idx",
    );
    expect(hnswIndex?.config.method).toBe("hnsw");
    const hnswColumn = hnswIndex?.config.columns[0] as
      | { name?: string; indexConfig?: { opClass?: string } }
      | undefined;
    expect(hnswColumn?.name).toBe("embedding");
    expect(hnswColumn?.indexConfig?.opClass).toBe("vector_cosine_ops");

    const ginIndex = config.indexes.find(
      (entry) => entry.config.name === "code_chunks_fts_gin_idx",
    );
    expect(ginIndex?.config.method).toBe("gin");
  });

  it("has every code_chunks and pr_reviews column from the spec", () => {
    expect(columnNames(codeChunks)).toEqual(
      expect.arrayContaining([
        "id",
        "repo_id",
        "file_path",
        "file_hash",
        "symbol_name",
        "start_line",
        "end_line",
        "language",
        "content",
        "embedding",
        "fts",
      ]),
    );
    expect(columnNames(prReviews)).toEqual(
      expect.arrayContaining([
        "id",
        "repo_id",
        "pr_number",
        "pr_title",
        "commit_sha",
        "delivery_id",
        "base_branch",
        "head_branch",
        "pr_url",
        "changed_files",
        "status",
        "summary",
        "error_message",
        "total_tokens",
        "estimated_cost_usd",
        "duration_ms",
        "created_at",
      ]),
    );
  });

  it("has every review_findings column from the spec", () => {
    expect(columnNames(reviewFindings)).toEqual(
      expect.arrayContaining([
        "id",
        "review_id",
        "file_path",
        "start_line",
        "end_line",
        "severity",
        "category",
        "title",
        "explanation",
        "proposed_diff",
        "verification_status",
        "sandbox_logs",
        "attempts",
      ]),
    );
  });

  it("cascades deletes from repositories and pr_reviews", () => {
    const chunkFk = getTableConfig(codeChunks).foreignKeys[0];
    const reviewFk = getTableConfig(prReviews).foreignKeys[0];
    const findingFk = getTableConfig(reviewFindings).foreignKeys[0];

    expect(chunkFk?.onDelete).toBe("cascade");
    expect(reviewFk?.onDelete).toBe("cascade");
    expect(findingFk?.onDelete).toBe("cascade");
  });

  it("stores encrypted BYOK credentials per user and provider", () => {
    const config = getTableConfig(userCredentials);

    expect(config.name).toBe("user_credentials");
    expect(columnNames(userCredentials)).toEqual(
      expect.arrayContaining([
        "id",
        "user_id",
        "provider",
        "encrypted_value",
        "fingerprint",
        "hint",
        "status",
        "last_validated_at",
        "created_at",
        "updated_at",
      ]),
    );

    const userFk = config.foreignKeys[0];
    expect(userFk?.onDelete).toBe("cascade");

    const uniqueIndex = config.indexes.find(
      (entry) => entry.config.name === "user_credentials_user_provider_unique",
    );
    expect(uniqueIndex?.config.unique).toBe(true);
  });

  it("stores active LLM and embedding provider preferences per user", () => {
    const config = getTableConfig(userAiPreferences);

    expect(config.name).toBe("user_ai_preferences");
    expect(columnNames(userAiPreferences)).toEqual(
      expect.arrayContaining([
        "id",
        "user_id",
        "llm_provider",
        "llm_model",
        "embedding_provider",
        "embedding_model",
        "created_at",
        "updated_at",
      ]),
    );
    expect(config.foreignKeys[0]?.onDelete).toBe("cascade");
  });

  it("defines Better-Auth tables with user cascade relations", () => {
    expect(
      [user, session, account, verification].map(
        (table) => getTableConfig(table).name,
      ),
    ).toEqual(["user", "session", "account", "verification"]);

    expect(columnNames(user)).toEqual(
      expect.arrayContaining([
        "id",
        "name",
        "email",
        "email_verified",
        "image",
        "created_at",
        "updated_at",
      ]),
    );
    expect(columnNames(session)).toEqual(
      expect.arrayContaining([
        "id",
        "expires_at",
        "token",
        "user_id",
        "ip_address",
        "user_agent",
      ]),
    );
    expect(columnNames(account)).toEqual(
      expect.arrayContaining([
        "id",
        "account_id",
        "provider_id",
        "user_id",
        "access_token",
        "refresh_token",
        "scope",
      ]),
    );
    expect(columnNames(verification)).toEqual(
      expect.arrayContaining(["id", "identifier", "value", "expires_at"]),
    );

    const sessionFk = getTableConfig(session).foreignKeys[0];
    const accountFk = getTableConfig(account).foreignKeys[0];
    expect(sessionFk?.onDelete).toBe("cascade");
    expect(accountFk?.onDelete).toBe("cascade");
  });

  it("tracks webhook deliveries with a unique delivery_id index for dedupe", () => {
    const config = getTableConfig(webhookDeliveries);

    expect(config.name).toBe("webhook_deliveries");
    expect(columnNames(webhookDeliveries)).toEqual(
      expect.arrayContaining([
        "id",
        "delivery_id",
        "event",
        "action",
        "repository_full_name",
        "commit_sha",
        "received_at",
      ]),
    );

    const uniqueIndex = config.indexes.find(
      (entry) => entry.config.name === "webhook_deliveries_delivery_id_unique",
    );
    expect(uniqueIndex?.config.unique).toBe(true);
  });
});
