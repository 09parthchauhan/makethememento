import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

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
  // UPDATE on the catalogue tables is column-level (migration 0005).
  categories: APPEND_ONLY,
  customers: READ_WRITE,
  accounts: READ_WRITE_DELETE,
  sessions: READ_WRITE_DELETE,
  verification_tokens: READ_WRITE_DELETE,
  // SELECT, INSERT and UPDATE are all column-level: MFA secrets/state are never directly accessible.
  admin_users: [],
  // Zero direct privileges; all access goes through SECURITY DEFINER system functions.
  admin_two_factor_recovery_codes: [],
  addresses: READ_WRITE_DELETE,
  products: APPEND_ONLY,
  product_sizes: APPEND_ONLY,
  product_templates: APPEND_ONLY,
  // UPDATE is column-level: file keys, size and identity never change.
  designs: ["SELECT", "INSERT", "DELETE"],
  // INSERT is column-level: order_number, created_at and updated_at come
  // only from their defaults.
  orders: ["SELECT"],
  order_items: APPEND_ONLY,
  payments: READ_WRITE,
  webhook_events: ["INSERT"],
  order_status_history: APPEND_ONLY,
  order_notes: APPEND_ONLY,
  // INSERT is column-level: a message never carries an order link.
  contact_messages: ["SELECT"],
  // INSERT is column-level: id and created_at come only from their defaults.
  admin_audit_log: ["SELECT"],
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

  test("leave drizzle-kit generate with no pending schema changes", () => {
    // Generate into a scratch copy so a pending change can never leave a new
    // migration file in the repository.
    const out = mkdtempSync(join(tmpdir(), "mm-drizzle-"));
    try {
      cpSync("src/server/db/migrations", out, { recursive: true });
      const before = readdirSync(out, { recursive: true }).sort();
      const result = spawnSync(
        process.execPath,
        [
          resolve("node_modules/drizzle-kit/bin.cjs"),
          "generate",
          "--dialect=postgresql",
          "--schema=./src/server/db/schema.ts",
          // drizzle-kit prefixes the path with ./, so it must be relative.
          `--out=${relative(process.cwd(), out)}`,
        ],
        {
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "", NODE_ENV: "test" },
          timeout: 60_000,
        },
      );
      const output = `${result.stdout}\n${result.stderr}`;
      expect(result.status, output).toBe(0);
      expect(output).toContain("No schema changes");
      expect(readdirSync(out, { recursive: true }).sort()).toEqual(before);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);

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
    [
      "admin_users",
      ["customer_id", "disabled_at", "email", "role", "updated_at"],
    ],
    ["contact_messages", ["status", "updated_at"]],
    [
      "designs",
      [
        "customer_id",
        "edit_settings",
        "guest_session_id",
        "product_template_id",
        "updated_at",
      ],
    ],
    [
      "orders",
      ["canvaschamp_ref", "carrier", "status", "tracking_number", "updated_at"],
    ],
    [
      "product_sizes",
      [
        "active",
        "attributes",
        "compare_at_price_usd_cents",
        "height_in",
        "label",
        "price_usd_cents",
        "sort_order",
        "updated_at",
        "width_in",
      ],
    ],
    [
      "products",
      [
        "active",
        "category_id",
        "compare_at_enabled",
        "description",
        "image_keys",
        "name",
        "product_type",
        "purchase_mode",
        "slug",
        "sort_order",
        "updated_at",
      ],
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

  test.each([
    [
      "orders",
      "INSERT",
      [
        "canvaschamp_ref",
        "carrier",
        "currency",
        "customer_id",
        "email",
        "guest_lookup_token",
        "id",
        "shipping_address",
        "shipping_usd_cents",
        "status",
        "subtotal_usd_cents",
        "tax_usd_cents",
        "total_usd_cents",
        "tracking_number",
      ],
    ],
    [
      "contact_messages",
      "INSERT",
      ["created_at", "email", "id", "message", "name", "status", "updated_at"],
    ],
    ["admin_users", "INSERT", ["customer_id", "disabled_at", "email", "role"]],
    [
      "admin_users",
      "SELECT",
      [
        "created_at",
        "customer_id",
        "disabled_at",
        "email",
        "id",
        "role",
        "two_factor_enabled_at",
        "updated_at",
      ],
    ],
  ] as const)(
    "grants %s on only the planned columns of %s",
    async (table, privilege, expected) => {
      const columns = await rows<{ name: string; allowed: boolean }>(sql`
        select column_name as name,
          has_column_privilege('mm_app', ${`public.${table}`}, column_name, ${privilege}) as allowed
        from information_schema.columns
        where table_schema = 'public' and table_name = ${table}
      `);
      const granted = columns.filter((c) => c.allowed).map((c) => c.name);
      expect(granted.sort()).toEqual(expected);
    },
  );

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
