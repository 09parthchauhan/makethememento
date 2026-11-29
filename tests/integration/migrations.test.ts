import { readFileSync } from "node:fs";

import { sql } from "drizzle-orm";
import { afterAll, describe, expect, test } from "vitest";

import { connectAsOwner } from "./db";
import { ALL_TABLES } from "./fixtures";

const { db, close } = connectAsOwner();
afterAll(close);

const TABLE_PRIVILEGES = [
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "TRUNCATE",
  "REFERENCES",
  "TRIGGER",
] as const;

const READ_WRITE = ["SELECT", "INSERT", "UPDATE"] as const;
const READ_WRITE_DELETE = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;
const APPEND_ONLY = ["SELECT", "INSERT"] as const;

// Table-level privileges for mm_app. Column-level grants are checked separately.
const MM_APP_TABLE_PRIVILEGES: Record<
  (typeof ALL_TABLES)[number],
  readonly string[]
> = {
  customers: READ_WRITE,
  accounts: READ_WRITE_DELETE,
  sessions: READ_WRITE_DELETE,
  verification_tokens: READ_WRITE_DELETE,
  admin_users: READ_WRITE,
  addresses: READ_WRITE_DELETE,
  products: READ_WRITE,
  product_sizes: READ_WRITE,
  product_templates: READ_WRITE,
  designs: READ_WRITE_DELETE,
  orders: APPEND_ONLY,
  order_items: APPEND_ONLY,
  payments: READ_WRITE,
  webhook_events: ["INSERT"],
  order_status_history: APPEND_ONLY,
  order_notes: APPEND_ONLY,
  contact_messages: APPEND_ONLY,
};

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(query)) as unknown as T[];
}

describe("migrations from an empty database", () => {
  test("record every journal entry", async () => {
    const journal = JSON.parse(
      readFileSync("src/server/db/migrations/meta/_journal.json", "utf8"),
    ) as { entries: unknown[] };
    const [applied] = await rows<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(journal.entries.length).toBeGreaterThan(0);
    expect(applied?.count).toBe(journal.entries.length);
  });

  test("create exactly the architecture tables in public", async () => {
    const tables = await rows<{ name: string }>(
      sql`select tablename as name from pg_tables where schemaname = 'public' order by 1`,
    );
    expect(tables.map((t) => t.name)).toEqual([...ALL_TABLES].sort());
  });

  test("enable and force row-level security on every table", async () => {
    const tables = await rows<{
      name: string;
      enabled: boolean;
      forced: boolean;
    }>(sql`
      select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
    `);
    expect(tables).toHaveLength(ALL_TABLES.length);
    for (const table of tables) {
      expect(table, table.name).toMatchObject({ enabled: true, forced: true });
    }
  });

  test("give every table at least one policy for mm_app only", async () => {
    const policies = await rows<{ table: string; roles: string[] }>(sql`
      select tablename as table, roles from pg_policies where schemaname = 'public'
    `);
    for (const table of ALL_TABLES) {
      expect(
        policies.some((p) => p.table === table),
        `${table} has a policy`,
      ).toBe(true);
    }
    for (const policy of policies) {
      expect(policy.roles, policy.table).toEqual(["mm_app"]);
    }
  });
});

describe("mm_app role", () => {
  test("is a group role without login or elevated attributes", async () => {
    const [role] = await rows<Record<string, boolean>>(sql`
      select rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
      from pg_roles where rolname = 'mm_app'
    `);
    expect(role).toEqual({
      rolcanlogin: false,
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
    });
  });

  test.each(ALL_TABLES)(
    "has only the planned privileges on %s",
    async (table) => {
      const granted: string[] = [];
      for (const privilege of TABLE_PRIVILEGES) {
        const [row] = await rows<{ ok: boolean }>(
          sql`select has_table_privilege('mm_app', ${`public.${table}`}, ${privilege}) as ok`,
        );
        if (row?.ok) {
          granted.push(privilege);
        }
      }
      expect(granted).toEqual([...MM_APP_TABLE_PRIVILEGES[table]]);
    },
  );

  test("can read webhook event metadata but never the raw payload", async () => {
    const columns = await rows<{
      name: string;
      canSelect: boolean;
      canUpdate: boolean;
    }>(sql`
      select column_name as name,
        has_column_privilege('mm_app', 'public.webhook_events', column_name, 'SELECT') as "canSelect",
        has_column_privilege('mm_app', 'public.webhook_events', column_name, 'UPDATE') as "canUpdate"
      from information_schema.columns
      where table_schema = 'public' and table_name = 'webhook_events'
    `);
    const byName = Object.fromEntries(columns.map((c) => [c.name, c]));
    expect(byName.payload).toMatchObject({
      canSelect: false,
      canUpdate: false,
    });
    expect(byName.processed_at).toMatchObject({
      canSelect: true,
      canUpdate: true,
    });
    for (const column of columns.filter((c) => c.name !== "processed_at")) {
      expect(column.canUpdate, column.name).toBe(false);
    }
  });

  test.each([
    ["contact_messages", ["status", "updated_at"]],
    [
      "orders",
      ["canvaschamp_ref", "carrier", "status", "tracking_number", "updated_at"],
    ],
  ])("can update only the planned columns of %s", async (table, expected) => {
    const columns = await rows<{ name: string; canUpdate: boolean }>(sql`
      select column_name as name,
        has_column_privilege('mm_app', ${`public.${table}`}, column_name, 'UPDATE') as "canUpdate"
      from information_schema.columns
      where table_schema = 'public' and table_name = ${table}
    `);
    const updatable = columns.filter((c) => c.canUpdate).map((c) => c.name);
    expect(updatable.sort()).toEqual(expected);
  });

  test("can draw order numbers from the sequence that starts at 100001", async () => {
    const [sequence] = await rows<{ start: string; usable: boolean }>(sql`
      select start_value::text as start,
        has_sequence_privilege('mm_app', 'public.order_number_seq', 'USAGE') as usable
      from pg_sequences where schemaname = 'public' and sequencename = 'order_number_seq'
    `);
    expect(sequence).toEqual({ start: "100001", usable: true });
  });

  test("cannot see the migration history schema", async () => {
    const [row] = await rows<{ ok: boolean }>(
      sql`select has_schema_privilege('mm_app', 'drizzle', 'USAGE') as ok`,
    );
    expect(row?.ok).toBe(false);
  });
});

describe("Supabase API roles", () => {
  test.each(["anon", "authenticated"])(
    "%s has no privileges on any table or sequence",
    async (role) => {
      const leaks = await rows<{ name: string }>(sql`
        select c.relname as name
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'S')
          and (
            (c.relkind = 'r' and has_table_privilege(${role}, c.oid,
              'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'))
            or (c.relkind = 'S' and has_sequence_privilege(${role}, c.oid, 'USAGE, SELECT, UPDATE'))
            or has_any_column_privilege(${role}, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
          )
      `);
      expect(leaks).toEqual([]);
    },
  );
});
