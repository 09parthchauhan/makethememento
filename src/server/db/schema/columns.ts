import { sql, type SQL } from "drizzle-orm";
import {
  char,
  check,
  timestamp,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const id = () => uuid("id").primaryKey().defaultRandom();

export const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const currency = () =>
  char("currency", { length: 3 }).notNull().default("USD");

export function usdOnly(name: string, column: AnyPgColumn) {
  return check(name, sql`${column} = 'USD'`);
}

export function nonNegative(name: string, column: AnyPgColumn) {
  return check(name, sql`${column} >= 0`);
}

/** Tokens and cookies are stored only as lowercase SHA-256 hex digests. */
export function sha256Hex(column: AnyPgColumn): SQL {
  return sql`${column} ~ '^[0-9a-f]{64}$'`;
}
