import { defineConfig } from "drizzle-kit";

import { assertOperatorModeDisabled } from "./scripts/operator-mode.mjs";

assertOperatorModeDisabled(process.env);

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl) {
  let parsedDatabaseUrl: URL | undefined;
  try {
    parsedDatabaseUrl = new URL(databaseUrl);
  } catch {
    // Malformed values continue to Drizzle's existing validation path.
  }

  if (parsedDatabaseUrl) {
    const hostname = parsedDatabaseUrl.hostname
      .toLowerCase()
      .replace(/\.$/, "");
    const placeholderHostname =
      hostname === "invalid" || hostname.endsWith(".invalid");
    const placeholderLoopback =
      hostname === "127.0.0.1" && parsedDatabaseUrl.port === "1";

    if (placeholderHostname || placeholderLoopback) {
      throw new Error(
        "Drizzle commands refuse placeholder DATABASE_URL values.",
      );
    }
  }
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./src/server/db/migrations",
  strict: true,
  ...(databaseUrl ? { dbCredentials: { url: databaseUrl } } : {}),
});
