import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  codeChunks,
  prReviews,
  repositories,
  reviewFindings,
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
        "github_repo_id",
        "owner",
        "name",
        "default_branch",
        "last_indexed_commit",
        "status",
        "created_at",
      ]),
    );
  });

  it("stores code chunk embeddings as vector(1536) with a generated tsvector", () => {
    const columns = getTableConfig(codeChunks).columns;
    const embedding = columns.find((column) => column.name === "embedding");
    const fts = columns.find((column) => column.name === "fts");

    expect(embedding?.getSQLType()).toBe("vector(1536)");
    expect(fts?.getSQLType()).toBe("tsvector");
    expect(fts?.generated).toBeDefined();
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
        "status",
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
});
