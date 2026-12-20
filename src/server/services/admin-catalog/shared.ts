import "server-only";

import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { AdminCatalogError } from "../admin-catalog-errors";

/**
 * updated_at for every admin update: the millisecond-truncated database clock,
 * or one millisecond after the row's current value if that is later, so two
 * writes in the same millisecond still get distinct, increasing values. The
 * schema has no trigger and drizzle's $onUpdate uses the app clock, so this is
 * always set explicitly.
 */
export function bumpUpdatedAt(updatedAt: AnyPgColumn): SQL {
  return sql`greatest(date_trunc('milliseconds', clock_timestamp()), ${updatedAt} + interval '1 millisecond')`;
}

/** Compares at millisecond precision, the precision of the API's timestamps. */
export function assertFresh(current: Date, expectedUpdatedAt: string): void {
  if (current.getTime() !== Date.parse(expectedUpdatedAt)) {
    throw new AdminCatalogError("stale_write");
  }
}

// Unique-constraint names from migration 0005's snapshot.
const uniqueViolations = {
  categories_name_unique: "name_taken",
  categories_slug_unique: "slug_taken",
} as const;

function postgresError(error: unknown): {
  code?: unknown;
  constraint_name?: unknown;
} | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (typeof current === "object" && "code" in current) {
      return current as { code?: unknown; constraint_name?: unknown };
    }
    current =
      typeof current === "object" && "cause" in current
        ? current.cause
        : undefined;
  }
  return null;
}

/**
 * Turns a known database constraint failure into a typed admin error. Any
 * other error is returned unchanged for the route to log as a safe 500.
 */
export function mapDbError(error: unknown): unknown {
  const pg = postgresError(error);
  if (pg?.code === "23505" && typeof pg.constraint_name === "string") {
    const code = (uniqueViolations as Record<string, AdminCatalogErrorCode>)[
      pg.constraint_name
    ];
    if (code) return new AdminCatalogError(code);
  }
  return error;
}

type AdminCatalogErrorCode = ConstructorParameters<typeof AdminCatalogError>[0];
