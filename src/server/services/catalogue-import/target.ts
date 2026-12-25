import { z } from "zod";

/** A refused target or flag. Messages never contain the database URL or any part of it. */
export class ImportTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportTargetError";
  }
}

export type ImportFlags = {
  confirm: boolean;
  remote: boolean;
  file?: string;
};

export function parseImportFlags(argv: readonly string[]): ImportFlags {
  const flags: ImportFlags = { confirm: false, remote: false };
  for (const arg of argv) {
    if (arg === "--confirm") flags.confirm = true;
    else if (arg === "--target=remote") flags.remote = true;
    else if (arg.startsWith("--target=")) {
      throw new ImportTargetError("--target only accepts the value remote.");
    } else if (arg.startsWith("--file=") && arg.length > "--file=".length) {
      flags.file = arg.slice("--file=".length);
    } else {
      throw new ImportTargetError(
        "Unknown option. Use --confirm, --target=remote or --file=<path>.",
      );
    }
  }
  return flags;
}

/** Shows only the first two and last characters, so a name can be recognised but not read. */
export function maskIdentifier(value: string): string {
  if (value.length <= 4) return "****";
  return `${value.slice(0, 2)}***${value.slice(-1)}`;
}

export type ImportTarget = {
  url: string;
  /** Masked host and database name: the only thing that may be printed. */
  description: string;
};

/**
 * The write target comes only from IMPORT_DATABASE_URL: never DATABASE_URL,
 * never a file. A database whose name does not end in _test needs the explicit
 * --target=remote flag.
 */
export function resolveImportTarget(
  env: Record<string, string | undefined>,
  remote: boolean,
): ImportTarget {
  const value = env.IMPORT_DATABASE_URL?.trim();
  if (!value) {
    throw new ImportTargetError(
      "IMPORT_DATABASE_URL is not set. Refusing to write.",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ImportTargetError(
      "IMPORT_DATABASE_URL is not a valid Postgres URL.",
    );
  }
  if (!/^postgres(?:ql)?:$/.test(parsed.protocol)) {
    throw new ImportTargetError(
      "IMPORT_DATABASE_URL is not a valid Postgres URL.",
    );
  }
  let database: string;
  try {
    database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  } catch {
    throw new ImportTargetError(
      "IMPORT_DATABASE_URL is not a valid Postgres URL.",
    );
  }
  if (!parsed.hostname || !database) {
    throw new ImportTargetError(
      "IMPORT_DATABASE_URL must name a host and a database.",
    );
  }
  if (!database.endsWith("_test") && !remote) {
    throw new ImportTargetError(
      "Refusing to write: the database name does not end in _test. Add --target=remote to write to another database on purpose.",
    );
  }
  return {
    url: value,
    description: `host ${maskIdentifier(parsed.hostname)}, database ${maskIdentifier(database)}`,
  };
}

/** The existing admin_users row whose id the audit rows carry. */
export function resolveImportAdminId(
  env: Record<string, string | undefined>,
): string {
  const parsed = z.uuid().safeParse(env.IMPORT_ADMIN_USER_ID?.trim());
  if (!parsed.success) {
    throw new ImportTargetError(
      "IMPORT_ADMIN_USER_ID must be the id (uuid) of an existing admin user.",
    );
  }
  return parsed.data;
}
