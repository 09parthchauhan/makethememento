import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { expect } from "vitest";

import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import * as schema from "@/server/db/schema";

import { requireTestDatabaseUrl } from "./database-url";

/** Owner connection. On local Postgres this is a superuser, so RLS is bypassed. */
export function connectAsOwner() {
  const client = postgres(requireTestDatabaseUrl(), {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  return { db: drizzle(client, { schema }), close: () => client.end() };
}

export type TestDb = ReturnType<typeof connectAsOwner>["db"];
export type TestTx = Parameters<Parameters<TestDb["transaction"]>[0]>[0];

class RollbackSignal extends Error {}

/**
 * Runs `fn` as the least-privilege mm_app role with the given actor settings,
 * then rolls back so tests never leak writes into each other.
 * `actor: null` means no settings at all (the default-deny case).
 */
export async function asApp<T>(
  db: TestDb,
  actor: DbActor | null,
  fn: (tx: TestTx) => Promise<T>,
): Promise<T> {
  let result: { value: T } | undefined;
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local role mm_app`);
      if (actor) {
        await tx.execute(actorSettingsQuery(actor));
      }
      result = { value: await fn(tx) };
      throw new RollbackSignal();
    });
  } catch (error) {
    if (!(error instanceof RollbackSignal)) {
      throw error;
    }
  }
  if (!result) {
    throw new Error("asApp finished without a result");
  }
  return result.value;
}

function sqlState(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (
      typeof current === "object" &&
      "code" in current &&
      typeof current.code === "string" &&
      /^[0-9A-Z]{5}$/.test(current.code)
    ) {
      return current.code;
    }
    current =
      typeof current === "object" && "cause" in current
        ? current.cause
        : undefined;
  }
  return undefined;
}

/** Asserts that a database call fails with the given Postgres SQLSTATE. */
export async function expectPgError(
  operation: Promise<unknown>,
  code: string,
): Promise<void> {
  const outcome = await operation.then(
    () => ({ failed: false as const }),
    (error: unknown) => ({ failed: true as const, error }),
  );
  expect(outcome.failed, `expected SQLSTATE ${code}`).toBe(true);
  if (outcome.failed) {
    expect(sqlState(outcome.error)).toBe(code);
  }
}

export const SQLSTATE = {
  uniqueViolation: "23505",
  checkViolation: "23514",
  foreignKeyViolation: "23503",
  notNullViolation: "23502",
  insufficientPrivilege: "42501",
  invalidTextRepresentation: "22P02",
} as const;
