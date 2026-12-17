import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(process.cwd());

function parseEnvExampleKeys(content: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(?:#\s*)?([A-Z][A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) {
      vars.set(match[1]!, match[2] ?? "");
    }
  }
  return vars;
}

describe("environment configuration & Neon setup", () => {
  it("lists every runtime environment variable in .env.example with safe placeholders or defaults", () => {
    const envExample = readFileSync(path.join(ROOT, ".env.example"), "utf8");
    const vars = parseEnvExampleKeys(envExample);

    const requiredVariables = [
      "DATABASE_URL",
      "DATABASE_URL_UNPOOLED",
      "NEON_BRANCH",
      "NEON_API_KEY",
      "BETTER_AUTH_SECRET",
      "BETTER_AUTH_URL",
      "GITHUB_CLIENT_ID",
      "GITHUB_CLIENT_SECRET",
      "GITHUB_APP_ID",
      "GITHUB_APP_PRIVATE_KEY",
      "GITHUB_APP_SLUG",
      "GITHUB_APP_WEBHOOK_SECRET",
      "CREDENTIALS_ENCRYPTION_KEY",
      "PLATFORM_OPENAI_API_KEY",
      "PLATFORM_ANTHROPIC_API_KEY",
      "PLATFORM_GOOGLE_API_KEY",
      "PLATFORM_EMBEDDINGS_API_KEY",
      "PLATFORM_E2B_API_KEY",
      "AI_GATEWAY_API_KEY",
      "E2B_API_KEY",
      "DEMO_REPO_OWNER",
      "DEMO_REPO_NAME",
      "DEMO_REPO_BASE_BRANCH",
      "DEMO_REPO_HEAD_BRANCH",
      "DEMO_REPO_PR_NUMBER",
      "DEMO_REPO_PR_TITLE",
      "DEMO_REPO_PR_URL",
      "DEMO_REPO_USE_GITHUB_CLONE",
      "INNGEST_DEV",
      "INNGEST_EVENT_KEY",
      "INNGEST_SIGNING_KEY",
    ];

    for (const key of requiredVariables) {
      expect(vars.has(key), `${key} must be documented in .env.example`).toBe(
        true,
      );
    }

    // Secret variables must never contain real credentials in .env.example.
    for (const secretKey of [
      "BETTER_AUTH_SECRET",
      "GITHUB_CLIENT_ID",
      "GITHUB_CLIENT_SECRET",
      "GITHUB_APP_PRIVATE_KEY",
      "GITHUB_APP_WEBHOOK_SECRET",
      "CREDENTIALS_ENCRYPTION_KEY",
      "PLATFORM_OPENAI_API_KEY",
      "PLATFORM_ANTHROPIC_API_KEY",
      "PLATFORM_GOOGLE_API_KEY",
      "PLATFORM_EMBEDDINGS_API_KEY",
      "PLATFORM_E2B_API_KEY",
      "INNGEST_EVENT_KEY",
      "INNGEST_SIGNING_KEY",
      "NEON_API_KEY",
    ]) {
      expect(vars.get(secretKey)).toBe("");
    }

    // Neon URLs show pooled (-pooler) vs unpooled placeholders with TLS parameters.
    expect(vars.get("DATABASE_URL")).toContain("-pooler");
    expect(vars.get("DATABASE_URL")).toContain(
      "sslmode=require&channel_binding=require",
    );
    expect(vars.get("DATABASE_URL_UNPOOLED")).not.toContain("-pooler");
    expect(vars.get("DATABASE_URL_UNPOOLED")).toContain(
      "sslmode=require&channel_binding=require",
    );
  });

  it("configures pooled runtime + direct migrations with pgvector extension and indexes", () => {
    const dbIndex = readFileSync(path.join(ROOT, "src/db/index.ts"), "utf8");
    expect(dbIndex).toContain("process.env.DATABASE_URL");
    expect(dbIndex).toContain("new Pool");
    expect(dbIndex).toContain("attachDatabasePool");

    const drizzleConfig = readFileSync(
      path.join(ROOT, "drizzle.config.ts"),
      "utf8",
    );
    expect(drizzleConfig).toContain("process.env.DATABASE_URL_UNPOOLED");

    const migrationFiles = readdirSync(path.join(ROOT, "drizzle"))
      .filter((name) => name.endsWith(".sql"))
      .sort();
    expect(migrationFiles.length).toBeGreaterThan(0);

    const initialMigration = readFileSync(
      path.join(ROOT, "drizzle", migrationFiles[0]!),
      "utf8",
    );
    expect(initialMigration).toContain("CREATE EXTENSION IF NOT EXISTS vector;");

    const allMigrationsSql = migrationFiles
      .map((file) => readFileSync(path.join(ROOT, "drizzle", file), "utf8"))
      .join("\n");
    expect(allMigrationsSql).toContain("vector(1536)");
    expect(allMigrationsSql).toContain("vector_cosine_ops");
    expect(allMigrationsSql).toContain('USING gin ("fts")');

    const readme = readFileSync(path.join(ROOT, "README.md"), "utf8");
    expect(readme).toContain("DATABASE_URL_UNPOOLED");
    expect(readme).toContain("-pooler");
    expect(readme).toContain("pgvector");
    expect(readme).toContain("preview/");
    expect(readme).toContain("dev/");
  });
});
