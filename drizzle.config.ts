import "dotenv/config";
import { defineConfig } from "drizzle-kit";

const defaultDatabaseUrl =
  "postgres://patchpilot:patchpilot@localhost:5433/patchpilot";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? defaultDatabaseUrl,
  },
  verbose: true,
  strict: true,
});
