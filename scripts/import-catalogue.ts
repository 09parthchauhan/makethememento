// Catalogue import: loads data/catalogue/*.csv through the admin catalogue
// services. Dry run by default (no database connection). Writing needs
// --confirm, IMPORT_DATABASE_URL and IMPORT_ADMIN_USER_ID.
// See docs/catalogue-import.md. Agents must never run it against Supabase.
//
//   node scripts/import-catalogue.ts [--file=data/catalogue/<name>.csv]
//   IMPORT_DATABASE_URL=... IMPORT_ADMIN_USER_ID=... \
//     node scripts/import-catalogue.ts --confirm [--target=remote]
import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import "./import-hooks.mjs";
import { assertOperatorModeDisabled } from "./operator-mode.mjs";
import { verificationEnv } from "./verification-env.mjs";

const DEFAULT_FILE = "data/catalogue/launch-catalogue-part1.csv";

function catalogueFile(requested: string | undefined): string {
  const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const path = resolve(root, requested ?? DEFAULT_FILE);
  const inside = relative(resolve(root, "data/catalogue"), path);
  if (
    inside.startsWith("..") ||
    inside.includes(sep) ||
    !path.endsWith(".csv")
  ) {
    throw new Error("--file must be a .csv file directly in data/catalogue.");
  }
  return path;
}

export async function importCatalogue(
  argv: readonly string[],
  environment: Record<string, string | undefined> = process.env,
): Promise<void> {
  assertOperatorModeDisabled(environment);
  const { parseImportFlags, resolveImportAdminId, resolveImportTarget } =
    await import("@/server/services/catalogue-import/target");
  const { loadCatalogue } =
    await import("@/server/services/catalogue-import/validate");
  const { buildPlan, formatPlanSummary } =
    await import("@/server/services/catalogue-import/plan");

  const flags = parseImportFlags(argv);
  const text = readFileSync(catalogueFile(flags.file), "utf8");
  const { products, issues } = loadCatalogue(text);
  if (issues.length > 0) {
    for (const issue of issues) {
      console.error(`Row ${issue.row}: ${issue.message}`);
    }
    throw new Error(
      `The catalogue file has ${issues.length} problem(s). Nothing was written.`,
    );
  }

  if (!flags.confirm) {
    console.log(formatPlanSummary(buildPlan(products, null)));
    console.log(
      "Dry run: no database connection was opened. The counts assume an empty catalogue.\nAdd --confirm (with IMPORT_DATABASE_URL and IMPORT_ADMIN_USER_ID) to write.",
    );
    return;
  }

  const target = resolveImportTarget(environment, flags.remote);
  const adminUserId = resolveImportAdminId(environment);
  console.log(`Target: ${target.description}`);

  // The admin services read DATABASE_URL through the app's env module. Every
  // value except the database URL is an explicit fake that is never contacted,
  // so nothing from the caller's environment or any .env file is used.
  for (const [name, value] of Object.entries(verificationEnv)) {
    process.env[name] = value;
  }
  process.env.DATABASE_URL = target.url;
  delete process.env.IMPORT_DATABASE_URL;

  const run = await import("@/server/services/catalogue-import/run");
  const { applyPlan } =
    await import("@/server/services/catalogue-import/apply");
  try {
    let prepared;
    try {
      prepared = await run.prepareImport(text, adminUserId);
    } catch (error) {
      // Same "Row N: message" lines as the dry run; the issues carry no secrets.
      if (error instanceof run.ImportValidationError) {
        for (const issue of error.issues) {
          console.error(`Row ${issue.row}: ${issue.message}`);
        }
      }
      throw error;
    }
    const { plan, services } = prepared;
    console.log(formatPlanSummary(plan));
    const counts = await applyPlan(plan, services);
    console.log(
      `Done. Products: created ${counts.productsCreated}, existing ${counts.productsExisting}. Sizes: created ${counts.sizesCreated}, updated ${counts.sizesUpdated}, unchanged ${counts.sizesUnchanged}.`,
    );
  } finally {
    await run.closeImportConnection();
  }
}

const SAFE_ERRORS = new Set([
  "ImportTargetError",
  "ImportApplyError",
  "ImportAdminError",
  "DatabaseRoleError",
]);

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  importCatalogue(process.argv.slice(2)).catch((error: unknown) => {
    // Only typed errors with fixed messages are shown; anything else could
    // carry connection details.
    const safe = error instanceof Error && SAFE_ERRORS.has(error.name);
    const known =
      error instanceof Error &&
      (error.name === "ImportValidationError" ||
        error.message.startsWith("The catalogue file has") ||
        error.message.startsWith("--file must"));
    console.error(
      `Import refused: ${safe || known ? (error as Error).message : "an unexpected error occurred."}`,
    );
    process.exitCode = 1;
  });
}
