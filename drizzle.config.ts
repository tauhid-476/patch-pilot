import "dotenv/config";
import { defineConfig } from "drizzle-kit";

// Migrations and schema pushes use the direct (unpooled) Neon connection.
// Runtime queries in the app use the pooled DATABASE_URL (see src/db/index.ts).
const databaseUrl =
  process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL_UNPOOLED (preferred) or DATABASE_URL must be set to run Drizzle Kit.",
  );
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
  verbose: true,
  strict: true,
});
