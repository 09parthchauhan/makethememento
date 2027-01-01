import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { expectPgError, SQLSTATE } from "./db";
import { requireTestDatabaseUrl } from "./database-url";

// Upgrades a 0007 database that already holds admin_users, sessions and
// customers to 0008_admin_mfa. It runs in its own disposable database. The
// owner has BYPASSRLS but not superuser, like Supabase's postgres role, which
// docs/admin-mfa.md requires for the SECURITY DEFINER functions. Supabase's
// default grants to anon/authenticated are simulated so 0008 must revoke them.
const MIGRATIONS = "src/server/db/migrations";
const OWNER_ROLE = "mm_mfa_upgrade_owner_test";
const LAST_BEFORE_MFA = "0007_sizes_compare_at_price";

const testUrl = new URL(requireTestDatabaseUrl());
const testName = decodeURIComponent(testUrl.pathname.replace(/^\//, ""));
const upgradeName = `${testName.replace(/_test$/, "")}_mfa_upgrade_test`;
if (!/^[a-z0-9_]+_mfa_upgrade_test$/.test(upgradeName)) {
  throw new Error("The test database name is not usable for the upgrade test.");
}
const upgradeUrl = new URL(testUrl.href);
upgradeUrl.pathname = `/${upgradeName}`;

type Journal = { entries: { tag: string }[] };
const journal = JSON.parse(
  readFileSync(`${MIGRATIONS}/meta/_journal.json`, "utf8"),
) as Journal;
const mfaIndex = journal.entries.findIndex((e) => e.tag === "0008_admin_mfa");

const tempDirs: string[] = [];

function migrationsUpTo(tag: string): string {
  const index = journal.entries.findIndex((entry) => entry.tag === tag);
  if (index < 0) throw new Error(`unknown migration ${tag}`);
  const entries = journal.entries.slice(0, index + 1);
  const dir = mkdtempSync(join(tmpdir(), "mm-mfa-migrations-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "meta"));
  for (const entry of entries) {
    cpSync(`${MIGRATIONS}/${entry.tag}.sql`, join(dir, `${entry.tag}.sql`));
  }
  writeFileSync(
    join(dir, "meta", "_journal.json"),
    JSON.stringify({ ...journal, entries }),
  );
  return dir;
}

const connectionOptions = { max: 1, prepare: false, onnotice: () => {} };
const server = postgres(testUrl.href, connectionOptions);

async function migrateAsOwner(folder: string): Promise<void> {
  const client = postgres(upgradeUrl.href, connectionOptions);
  try {
    await client.unsafe(`set role ${OWNER_ROLE}`);
    await migrate(drizzle(client), { migrationsFolder: folder });
  } finally {
    await client.end();
  }
}

/** Superuser connection to the upgrade database. */
async function inspect<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const client = postgres(upgradeUrl.href, connectionOptions);
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Runs `fn` as mm_app with the given app.actor in a rolled-back transaction. */
async function asApp<T>(
  actor: "system" | "admin" | null,
  fn: (sql: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return inspect(async (sql) => {
    let result: { value: T } | undefined;
    await sql
      .begin(async (tx) => {
        await tx`set local role mm_app`;
        if (actor) await tx`select set_config('app.actor', ${actor}, true)`;
        result = { value: await fn(tx) };
        throw new Error("rollback");
      })
      .catch((error: unknown) => {
        if (!(error instanceof Error && error.message === "rollback")) {
          throw error;
        }
      });
    if (!result) throw new Error("asApp finished without a result");
    return result.value;
  });
}

const ADMIN_CUSTOMER = "b0000000-0000-4000-8000-000000000001";
const STAFF_CUSTOMER = "b0000000-0000-4000-8000-000000000002";
const ADMIN_ID = "a0000000-0000-4000-8000-0000000000a1";
const STAFF_ID = "a0000000-0000-4000-8000-0000000000a2";
const DISABLED_ID = "a0000000-0000-4000-8000-0000000000a3";
const ADMIN_COLUMNS = `id, email, role, customer_id as "customerId",
  two_factor_secret_encrypted as "secret", two_factor_enabled_at as "enabledAt",
  disabled_at as "disabledAt", created_at as "createdAt", updated_at as "updatedAt"`;
const MFA_FUNCTIONS = [
  "mfa_get_credentials(uuid, text)",
  "mfa_set_pending_secret(uuid, text, timestamp with time zone)",
  "mfa_confirm_enrollment(uuid, text, bigint, text[])",
  "mfa_record_totp_verification(uuid, text, bigint)",
  "mfa_consume_recovery_code(uuid, text, text)",
  "mfa_reencrypt_secret(uuid, text, text, text)",
  "mfa_self_reset_account(uuid, text, text, bigint, text)",
];

let before: { admins: postgres.Row[]; sessions: postgres.Row[] };

beforeAll(async () => {
  await server.unsafe(`drop database if exists "${upgradeName}" with (force)`);
  await server.unsafe(`
    do $$
    begin
      if not exists (select from pg_roles where rolname = '${OWNER_ROLE}') then
        create role ${OWNER_ROLE} nologin nosuperuser bypassrls;
      end if;
      if not exists (select from pg_roles where rolname = 'anon') then
        create role anon nologin;
      end if;
      if not exists (select from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
      end if;
    end $$;
  `);
  await server.unsafe(`create database "${upgradeName}" owner ${OWNER_ROLE}`);
  await inspect(async (sql) => {
    await sql.unsafe(`
      grant usage on schema public to anon, authenticated;
      alter default privileges for role ${OWNER_ROLE} in schema public grant all on tables to anon, authenticated;
      alter default privileges for role ${OWNER_ROLE} in schema public grant all on functions to anon, authenticated;
    `);
  });

  await migrateAsOwner(migrationsUpTo(LAST_BEFORE_MFA));
  await inspect(async (sql) => {
    await sql`
      insert into customers (id, email) values
        (${ADMIN_CUSTOMER}, 'legacy-admin@example.test'),
        (${STAFF_CUSTOMER}, 'legacy-staff@example.test')
    `;
    await sql`
      insert into admin_users
        (id, email, role, customer_id, two_factor_secret_encrypted, two_factor_enabled_at, disabled_at, created_at, updated_at)
      values
        (${ADMIN_ID}, 'legacy-admin@example.test', 'admin', ${ADMIN_CUSTOMER},
          'v2:synthetic-iv:synthetic-tag:synthetic-ciphertext', '2026-01-02T00:00:00Z', null,
          '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
        (${STAFF_ID}, 'legacy-staff@example.test', 'staff', ${STAFF_CUSTOMER},
          null, null, null, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
        (${DISABLED_ID}, 'legacy-disabled@example.test', 'admin', null,
          null, null, '2026-01-03T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-03T00:00:00Z')
    `;
    await sql`
      insert into sessions (session_token_hash, user_id, expires, created_at, two_factor_verified_at) values
        (${"a".repeat(64)}, ${ADMIN_CUSTOMER}, '2099-01-01T00:00:00Z', '2026-01-04T00:00:00Z', '2026-01-04T00:01:00Z'),
        (${"b".repeat(64)}, ${STAFF_CUSTOMER}, '2099-01-01T00:00:00Z', '2026-01-04T00:00:00Z', null)
    `;
    before = {
      admins: await sql.unsafe(
        `select ${ADMIN_COLUMNS} from admin_users order by email`,
      ),
      sessions: await sql`
        select session_token_hash as hash, user_id as "userId", expires, created_at as "createdAt",
          two_factor_verified_at as "verifiedAt"
        from sessions order by session_token_hash
      `,
    };
  });
  await migrateAsOwner(MIGRATIONS);
});

afterAll(async () => {
  await server.unsafe(`drop database if exists "${upgradeName}" with (force)`);
  await server.unsafe(`drop role if exists ${OWNER_ROLE}`);
  await server.end();
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("upgrading a populated 0007 database through 0009_admin_mfa_hardening", () => {
  test("applies every migration through the latest journal entry", async () => {
    expect(mfaIndex).toBeGreaterThan(0);
    const [row] = await inspect(
      (sql) => sql<{ count: number }[]>`
        select count(*)::int as count from drizzle.__drizzle_migrations
      `,
    );
    expect(row?.count).toBe(journal.entries.length);
    expect(before.admins).toHaveLength(3);
  });

  test("keeps existing admin_users and sessions rows unchanged, new MFA columns empty", async () => {
    const after = await inspect(async (sql) => ({
      admins: await sql.unsafe(
        `select ${ADMIN_COLUMNS} from admin_users order by email`,
      ),
      newColumns: await sql`
        select email, two_factor_pending_secret_encrypted as pending,
          two_factor_pending_expires_at as "pendingExpiresAt", two_factor_last_step as "lastStep"
        from admin_users order by email
      `,
      sessions: await sql`
        select session_token_hash as hash, user_id as "userId", expires, created_at as "createdAt",
          two_factor_verified_at as "verifiedAt"
        from sessions order by session_token_hash
      `,
      recoveryCodes: await sql`
        select count(*)::int as count from admin_two_factor_recovery_codes
      `,
    }));
    expect(after.admins).toEqual(before.admins);
    expect(after.sessions).toEqual(before.sessions);
    expect(after.newColumns).toEqual(
      before.admins.map((admin) => ({
        email: admin.email,
        pending: null,
        pendingExpiresAt: null,
        lastStep: null,
      })),
    );
    expect(after.recoveryCodes).toEqual([{ count: 0 }]);
  });

  test("narrows mm_app INSERT and UPDATE on admin_users to non-MFA columns", async () => {
    const columns = await inspect(
      (sql) => sql<
        { column: string; select: boolean; insert: boolean; update: boolean }[]
      >`
        select a.attname as column,
          has_column_privilege('mm_app', 'public.admin_users', a.attname, 'SELECT') as select,
          has_column_privilege('mm_app', 'public.admin_users', a.attname, 'INSERT') as insert,
          has_column_privilege('mm_app', 'public.admin_users', a.attname, 'UPDATE') as update
        from pg_attribute a
        where a.attrelid = 'public.admin_users'::regclass and a.attnum > 0 and not a.attisdropped
        order by a.attname
      `,
    );
    const granted = (kind: "select" | "insert" | "update") =>
      columns.filter((c) => c[kind]).map((c) => c.column);
    expect(granted("insert")).toEqual([
      "customer_id",
      "disabled_at",
      "email",
      "role",
    ]);
    expect(granted("update")).toEqual([
      "customer_id",
      "disabled_at",
      "email",
      "role",
      "updated_at",
    ]);
    // 0002's column-level SELECT survives; secrets and new MFA state stay hidden.
    expect(granted("select")).toEqual([
      "created_at",
      "customer_id",
      "disabled_at",
      "email",
      "id",
      "role",
      "two_factor_enabled_at",
      "updated_at",
    ]);
    const [table] = await inspect(
      (sql) => sql`
        select has_table_privilege('mm_app', 'public.admin_users', 'INSERT') as insert,
          has_table_privilege('mm_app', 'public.admin_users', 'UPDATE') as update
      `,
    );
    expect(table).toEqual({ insert: false, update: false });
  });

  test("mm_app cannot write MFA columns or read recovery codes directly", async () => {
    await expectPgError(
      asApp("admin", (tx) =>
        tx.unsafe(
          `update admin_users set two_factor_secret_encrypted = 'x' where id = '${STAFF_ID}'`,
        ),
      ),
      SQLSTATE.insufficientPrivilege,
    );
    await expectPgError(
      asApp("admin", (tx) =>
        tx.unsafe(
          `insert into admin_users (email, role, two_factor_enabled_at) values ('new@example.test', 'staff', now())`,
        ),
      ),
      SQLSTATE.insufficientPrivilege,
    );
    await expectPgError(
      asApp("system", (tx) =>
        tx.unsafe(`select * from admin_two_factor_recovery_codes`),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("keeps forced RLS on admin_users and sessions and forces it on recovery codes", async () => {
    const state = await inspect(async (sql) => ({
      tables: await sql`
        select relname as name, relrowsecurity as enabled, relforcerowsecurity as forced
        from pg_class
        where relnamespace = 'public'::regnamespace
          and relname in ('admin_users', 'sessions', 'customers', 'admin_audit_log', 'admin_two_factor_recovery_codes')
        order by relname
      `,
      policies: await sql`
        select tablename as table, policyname as name from pg_policies
        where schemaname = 'public' and tablename in ('admin_users', 'admin_two_factor_recovery_codes')
        order by tablename, policyname
      `,
      recoveryAcl: await sql`
        select r as role,
          has_table_privilege(r, 'public.admin_two_factor_recovery_codes', 'SELECT,INSERT,UPDATE,DELETE') as any
        from unnest(array['mm_app', 'anon', 'authenticated', 'public']) as r
      `,
    }));
    expect(state.tables).toEqual(
      [
        "admin_audit_log",
        "admin_two_factor_recovery_codes",
        "admin_users",
        "customers",
        "sessions",
      ].map((name) => ({ name, enabled: true, forced: true })),
    );
    expect(state.policies).toEqual([
      {
        table: "admin_two_factor_recovery_codes",
        name: "admin_two_factor_recovery_codes_deny_direct",
      },
      { table: "admin_users", name: "admin_users_admin_all" },
      { table: "admin_users", name: "admin_users_self_select" },
      { table: "admin_users", name: "admin_users_system_select" },
    ]);
    expect(state.recoveryAcl).toEqual(
      ["mm_app", "anon", "authenticated", "public"].map((role) => ({
        role,
        any: false,
      })),
    );

    expect(
      await asApp(
        null,
        (tx) => tx`select count(*)::int as count from admin_users`,
      ),
    ).toEqual([{ count: 0 }]);
    expect(
      await asApp(
        "system",
        (tx) => tx`select count(*)::int as count from admin_users`,
      ),
    ).toEqual([{ count: 3 }]);
  });

  test("grants the MFA functions to mm_app only, and they read upgraded rows", async () => {
    const grants = await inspect(
      (sql) => sql<{ fn: string; role: string; execute: boolean }[]>`
        select f as fn, r as role, has_function_privilege(r, ('public.' || f)::regprocedure, 'EXECUTE') as execute
        from unnest(${MFA_FUNCTIONS}::text[]) as f, unnest(array['mm_app', 'anon', 'authenticated', 'public']) as r
        order by f, r
      `,
    );
    for (const { fn, role, execute } of grants) {
      expect(execute, `${role} EXECUTE ${fn}`).toBe(role === "mm_app");
    }
    expect(grants).toHaveLength(MFA_FUNCTIONS.length * 4);

    const credentials = await asApp(
      "system",
      (tx) => tx`
        select two_factor_enabled_at as "enabledAt", two_factor_secret_encrypted as secret,
          two_factor_pending_secret_encrypted as pending, two_factor_last_step as "lastStep",
          updated_at as "updatedAt"
        from public.mfa_get_credentials(${ADMIN_ID}, ${"a".repeat(64)})
      `,
    );
    const legacyAdmin = before.admins.find((a) => a.id === ADMIN_ID);
    expect(credentials).toEqual([
      {
        enabledAt: legacyAdmin?.enabledAt,
        secret: legacyAdmin?.secret,
        pending: null,
        lastStep: null,
        updatedAt: legacyAdmin?.updatedAt,
      },
    ]);
    // A session hash that is not the admin's own live session yields nothing,
    // so a system actor cannot read another admin's ciphertext.
    expect(
      await asApp(
        "system",
        (tx) =>
          tx`select * from public.mfa_get_credentials(${ADMIN_ID}, ${"c".repeat(64)})`,
      ),
    ).toEqual([]);
    expect(
      await asApp(
        "system",
        (tx) =>
          tx`select * from public.mfa_get_credentials(${DISABLED_ID}, ${"a".repeat(64)})`,
      ),
    ).toEqual([]);
    await expectPgError(
      asApp(
        "admin",
        (tx) =>
          tx`select * from public.mfa_get_credentials(${ADMIN_ID}, ${"a".repeat(64)})`,
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });
  test("0009 clears MFA verification when the role changes after the upgrade", async () => {
    const [before] = await inspect(
      (sql) =>
        sql<{ verifiedAt: string | null }[]>`
        select two_factor_verified_at as "verifiedAt"
        from sessions where session_token_hash = ${"a".repeat(64)}
      `,
    );
    expect(before?.verifiedAt).not.toBeNull();
    await inspect(async (sql) => {
      await sql`update public.admin_users set role = 'staff' where id = ${ADMIN_ID}`;
    });
    const [after] = await inspect(
      (sql) =>
        sql<{ verifiedAt: string | null }[]>`
        select two_factor_verified_at as "verifiedAt"
        from sessions where session_token_hash = ${"a".repeat(64)}
      `,
    );
    expect(after?.verifiedAt).toBeNull();
  });
});
