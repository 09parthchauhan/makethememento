import { defineConfig } from "drizzle-kit";

import { assertOperatorModeDisabled } from "./scripts/operator-mode.mjs";

assertOperatorModeDisabled(process.env.MOCK_MODE);

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./src/server/db/migrations",
  strict: true,
  ...(process.env.DATABASE_URL
    ? { dbCredentials: { url: process.env.DATABASE_URL } }
    : {}),
});
