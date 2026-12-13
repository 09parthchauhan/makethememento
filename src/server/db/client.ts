import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { env } from "@/lib/env";
import { assertBackendServicesAvailable } from "@/lib/mock-mode";

import { withActor, type DbActor } from "./actor";
import { assertApplicationRole } from "./role";
import * as schema from "./schema";

function createDatabase(url: string) {
  // Supabase's transaction pooler does not support prepared statements.
  const client = postgres(url, { prepare: false });
  return drizzle(client, { schema });
}

type Database = ReturnType<typeof createDatabase>;

export type DbTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];

// One pool per server process. Caching on globalThis also stops development
// hot reloads from opening a new pool on every edit. postgres.js connects
// lazily, so nothing touches the network until the first query.
const cache = globalThis as typeof globalThis & { __mmDatabase?: Database };

function database(): Database {
  cache.__mmDatabase ??= createDatabase(env.DATABASE_URL);
  return cache.__mmDatabase;
}

type AppDatabase = Pick<Database, "transaction">;

// Every transaction proves its effective role before actor settings or the
// caller's queries run. There is deliberately no switch to skip this.
function roleCheckedDatabase(db: AppDatabase) {
  return {
    transaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) => {
        await assertApplicationRole(tx);
        return fn(tx);
      });
    },
  };
}

/**
 * The only way application code reaches the database: a transaction whose
 * row-level security context is `actor`. DATABASE_URL must be a login role
 * that is a member of mm_app, never the owner used for migrations. A
 * superuser, BYPASSRLS or non-mm_app role is refused with DatabaseRoleError.
 */
export function withDbActor<T>(
  actor: DbActor,
  fn: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  assertBackendServicesAvailable(process.env);
  return withActor(roleCheckedDatabase(database()), actor, fn);
}
