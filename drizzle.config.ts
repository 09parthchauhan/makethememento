import { defineConfig } from "drizzle-kit";

import { assertOperatorModeDisabled } from "./scripts/operator-mode.mjs";

assertOperatorModeDisabled(process.env);

const databaseUrl = process.env.DATABASE_URL;
const normalizedDatabaseUrl = databaseUrl?.toLowerCase();
if (
  normalizedDatabaseUrl &&
  (normalizedDatabaseUrl.includes(".invalid") ||
    normalizedDatabaseUrl.includes("127.0.0.1:1"))
) {
  throw new Error("Drizzle commands refuse placeholder DATABASE_URL values.");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./src/server/db/migrations",
  strict: true,
  ...(databaseUrl ? { dbCredentials: { url: databaseUrl } } : {}),
});
