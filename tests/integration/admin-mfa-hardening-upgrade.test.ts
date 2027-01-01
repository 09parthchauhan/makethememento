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

import { requireTestDatabaseUrl } from "./database-url";

// Upgrades a POPULATED 0008 database by applying 0009_admin_mfa_hardening
// alone, in its own disposable database. The owner has BYPASSRLS but not
// superuser, like Supabase's postgres role. Hostile default privileges grant
// every new function to anon, authenticated AND mm_app, so 0009 must revoke
// the trigger function from each of them explicitly.
const MIGRATIONS = "src/server/db/migrations";
const OWNER_ROLE = "mm_mfa_hardening_owner_test";
const BEFORE = "0008_admin_mfa";
const TARGET = "0009_admin_mfa_hardening";

const testUrl = new URL(requireTestDatabaseUrl());
const testName = decodeURIComponent(testUrl.pathname.replace(/^\//, ""));
const upgradeName = `${testName.replace(/_test$/, "")}_mfa_hardening_upgrade_test`;
if (!/^[a-z0-9_]+_mfa_hardening_upgrade_test$/.test(upgradeName)) {
  throw new Error("The test database name is not usable for the upgrade test.");
}
const upgradeUrl = new URL(testUrl.href);
upgradeUrl.pathname = `/${upgradeName}`;

type Journal = { entries: { tag: string }[] };
const journal = JSON.parse(
  readFileSync(`${MIGRATIONS}/meta/_journal.json`, "utf8"),
) as Journal;
const indexOf = (tag: string) =>
  journal.entries.findIndex((e) => e.tag === tag);

const tempDirs: string[] = [];

function migrationsUpTo(tag: string): string {
  const index = indexOf(tag);
  if (index < 0) throw new Error(`unknown migration ${tag}`);
  const entries = journal.entries.slice(0, index + 1);
  const dir = mkdtempSync(join(tmpdir(), "mm-mfa-hardening-"));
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

async function withClient<T>(
  fn: (sql: postgres.Sql) => Promise<T>,
): Promise<T> {
  const client = postgres(upgradeUrl.href, connectionOptions);
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function migrateAsOwner(folder: string): Promise<void> {
  await withClient(async (client) => {
    await client.unsafe(`set role ${OWNER_ROLE}`);
    await migrate(drizzle(client), { migrationsFolder: folder });
  });
}

async function appliedCount(): Promise<number> {
  const [row] = await withClient(
    (sql) =>
      sql<
        { count: number }[]
      >`select count(*)::int as count from drizzle.__drizzle_migrations`,
  );
  return row?.count ?? -1;
}

const ADMIN_CUSTOMER = "c0000000-0000-4000-8000-000000000001";
const STAFF_CUSTOMER = "c0000000-0000-4000-8000-000000000002";
const REMOVED_CUSTOMER = "c0000000-0000-4000-8000-000000000003";
const SHOPPER_CUSTOMER = "c0000000-0000-4000-8000-000000000004";
const ADMIN_ID = "a0000000-0000-4000-8000-0000000000b1";
const STAFF_ID = "a0000000-0000-4000-8000-0000000000b2";
const REMOVED_ID = "a0000000-0000-4000-8000-0000000000b3";
const hex = (seed: string) => seed.repeat(64).slice(0, 64);

type Snapshot = Awaited<ReturnType<typeof snapshot>>;

/** Every row, grant and policy that 0009 must leave exactly as it was. */
async function snapshot() {
  return withClient(async (sql) => ({
    admins:
      await sql`select to_jsonb(a) as row from public.admin_users a order by id`,
    sessions:
      await sql`select to_jsonb(s) as row from public.sessions s order by session_token_hash`,
    customers:
      await sql`select to_jsonb(c) as row from public.customers c order by id`,
    recoveryCodes:
      await sql`select to_jsonb(r) as row from public.admin_two_factor_recovery_codes r order by admin_user_id, code_hash`,
    audit:
      await sql`select to_jsonb(l) as row from public.admin_audit_log l order by id`,
    tables: await sql`
      select relname as name, relacl::text as acl, relrowsecurity as rls, relforcerowsecurity as forced
      from pg_class
      where relnamespace = 'public'::regnamespace and relname in ('admin_users', 'sessions')
      order by relname
    `,
    columns: await sql`
      select attrelid::regclass::text as "table", attname as column, attacl::text as acl
      from pg_attribute
      where attrelid in ('public.admin_users'::regclass, 'public.sessions'::regclass)
        and attnum > 0 and not attisdropped
      order by 1, 2
    `,
    policies: await sql`
      select tablename as "table", policyname as name, permissive, roles::text as roles, cmd, qual, with_check as "withCheck"
      from pg_policies
      where schemaname = 'public' and tablename in ('admin_users', 'sessions')
      order by 1, 2
    `,
    effective: await sql`
      select t as "table", r as role, p as privilege, has_table_privilege(r, ('public.' || t)::regclass, p) as granted
      from unnest(array['admin_users', 'sessions']) as t,
        unnest(array['mm_app', 'anon', 'authenticated', 'public']) as r,
        unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p
      order by 1, 2, 3
    `,
  }));
}

let before: Snapshot;
let after: Snapshot;
let countBefore = -1;
let countAfter = -1;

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
  await migrateAsOwner(migrationsUpTo(BEFORE));
  countBefore = await appliedCount();

  await withClient(async (sql) => {
    await sql.unsafe(`
      alter default privileges for role ${OWNER_ROLE} in schema public
        grant execute on functions to anon, authenticated, mm_app;
    `);
    await sql`
      insert into customers (id, email) values
        (${ADMIN_CUSTOMER}, 'hardening-admin@example.test'),
        (${STAFF_CUSTOMER}, 'hardening-staff@example.test'),
        (${REMOVED_CUSTOMER}, 'hardening-removed@example.test'),
        (${SHOPPER_CUSTOMER}, 'hardening-shopper@example.test')
    `;
    await sql`
      insert into admin_users
        (id, email, role, customer_id, two_factor_secret_encrypted, two_factor_enabled_at,
         two_factor_last_step, two_factor_pending_secret_encrypted, two_factor_pending_expires_at,
         disabled_at, created_at, updated_at)
      values
        (${ADMIN_ID}, 'hardening-admin@example.test', 'admin', ${ADMIN_CUSTOMER},
          'v3:00000000000000aa:c3ludGhldGljaXY=:c3ludGhldGljdGFn:Y2lwaGVy', '2026-01-02T00:00:00Z',
          55555, null, null, null, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
        (${STAFF_ID}, 'hardening-staff@example.test', 'staff', ${STAFF_CUSTOMER},
          'v3:00000000000000bb:c3ludGhldGljaXY=:c3ludGhldGljdGFn:Y2lwaGVy', '2026-01-02T00:00:00Z',
          44444, 'v3:00000000000000bb:cGVuZGluZ2l2:cGVuZGluZ3RhZw==:cGVuZGluZw==', '2099-01-01T00:00:00Z',
          null, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
        (${REMOVED_ID}, 'hardening-removed@example.test', 'staff', null,
          null, null, null, null, null, null, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')
    `;
    await sql`
      insert into admin_two_factor_recovery_codes (admin_user_id, code_hash, used_at) values
        (${ADMIN_ID}, ${hex("1")}, null),
        (${ADMIN_ID}, ${hex("2")}, '2026-01-03T00:00:00Z'),
        (${REMOVED_ID}, ${hex("3")}, null)
    `;
    await sql`
      insert into admin_audit_log (admin_user_id, actor_role, action, entity_type, entity_id, changes)
      values (${ADMIN_ID}, 'admin', 'mfa.enroll_confirmed', 'admin_user', ${ADMIN_ID}, '{"recoveryCodeCount":10}')
    `;
    await sql`
      insert into sessions (session_token_hash, user_id, expires, created_at, two_factor_verified_at) values
        (${hex("a")}, ${ADMIN_CUSTOMER}, '2099-01-01T00:00:00Z', '2026-01-04T00:00:00Z', '2026-01-04T00:01:00Z'),
        (${hex("b")}, ${ADMIN_CUSTOMER}, '2099-01-01T00:00:00Z', '2026-01-04T00:00:00Z', '2026-01-04T00:02:00Z'),
        (${hex("c")}, ${STAFF_CUSTOMER}, '2099-01-01T00:00:00Z', '2026-01-04T00:00:00Z', '2026-01-04T00:01:00Z'),
        (${hex("d")}, ${REMOVED_CUSTOMER}, '2099-01-01T00:00:00Z', '2026-01-04T00:00:00Z', '2026-01-04T00:01:00Z'),
        (${hex("e")}, ${SHOPPER_CUSTOMER}, '2099-01-01T00:00:00Z', '2026-01-04T00:00:00Z', '2026-01-04T00:01:00Z')
    `;
  });

  before = await snapshot();
  await migrateAsOwner(migrationsUpTo(TARGET));
  countAfter = await appliedCount();
  after = await snapshot();
});

afterAll(async () => {
  await server.unsafe(`drop database if exists "${upgradeName}" with (force)`);
  await server.unsafe(`drop role if exists ${OWNER_ROLE}`);
  await server.end();
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

async function verifiedHashes(): Promise<string[]> {
  const rows = await withClient(
    (sql) =>
      sql<{ hash: string }[]>`
        select session_token_hash as hash from public.sessions
        where two_factor_verified_at is not null order by 1
      `,
  );
  return rows.map((row) => row.hash);
}

describe("applying 0009_admin_mfa_hardening alone to a populated 0008 database", () => {
  test("applies exactly one migration: 0009", () => {
    expect(countBefore).toBe(indexOf(BEFORE) + 1);
    expect(countAfter).toBe(indexOf(TARGET) + 1);
    expect(countAfter - countBefore).toBe(1);
  });

  test("leaves every existing row unchanged, MFA rows and verified sessions included", () => {
    expect(before.admins).toHaveLength(3);
    expect(before.recoveryCodes).toHaveLength(3);
    expect(before.sessions).toHaveLength(5);
    expect(after.admins).toEqual(before.admins);
    expect(after.sessions).toEqual(before.sessions);
    expect(after.customers).toEqual(before.customers);
    expect(after.recoveryCodes).toEqual(before.recoveryCodes);
    expect(after.audit).toEqual(before.audit);
  });

  test("does not widen grants, RLS, or policies on sessions and admin_users", () => {
    expect(after.tables).toEqual(before.tables);
    expect(after.tables.every((t) => t.rls && t.forced)).toBe(true);
    expect(after.columns).toEqual(before.columns);
    expect(after.policies).toEqual(before.policies);
    expect(after.effective).toEqual(before.effective);
  });

  test("the trigger function is not executable by PUBLIC, anon, authenticated or mm_app", async () => {
    const grants = await withClient(
      (sql) => sql<{ role: string; execute: boolean; definer: boolean }[]>`
        select r as role,
          has_function_privilege(r, 'public.admin_access_change_clears_mfa()'::regprocedure, 'EXECUTE') as execute,
          (select prosecdef from pg_proc where oid = 'public.admin_access_change_clears_mfa()'::regprocedure) as definer
        from unnest(array['public', 'anon', 'authenticated', 'mm_app']) as r
        order by r
      `,
    );
    expect(grants).toEqual(
      ["anon", "authenticated", "mm_app", "public"].map((role) => ({
        role,
        execute: false,
        definer: true,
      })),
    );
  });

  test("the trigger exists and fires on update and delete", async () => {
    const triggers = await withClient(
      (sql) => sql<{ name: string; enabled: string; definition: string }[]>`
        select tgname as name, tgenabled as enabled, pg_get_triggerdef(oid) as definition
        from pg_trigger
        where tgrelid = 'public.admin_users'::regclass and not tgisinternal and tgname like '%clears_mfa'
      `,
    );
    expect(triggers).toEqual([
      {
        name: "admin_users_access_change_clears_mfa",
        enabled: "O",
        definition: expect.stringContaining(
          "AFTER DELETE OR UPDATE ON public.admin_users FOR EACH ROW",
        ) as unknown as string,
      },
    ]);
  });

  test("the trigger works on the upgraded rows over the owner and mm_app connections", async () => {
    expect(await verifiedHashes()).toEqual(["a", "b", "c", "d", "e"].map(hex));

    // Owner (non-superuser, BYPASSRLS): role change, updated_at untouched.
    await withClient(async (sql) => {
      await sql.unsafe(`set role ${OWNER_ROLE}`);
      await sql`update public.admin_users set role = 'staff' where id = ${ADMIN_ID}`;
    });
    expect(await verifiedHashes()).toEqual(["c", "d", "e"].map(hex));

    // mm_app as an admin actor: disabling staff.
    await withClient(async (sql) => {
      await sql.begin(async (tx) => {
        await tx`set local role mm_app`;
        await tx`select set_config('app.actor', 'admin', true)`;
        await tx`update public.admin_users set disabled_at = now() where id = ${STAFF_ID}`;
      });
    });
    expect(await verifiedHashes()).toEqual(["d", "e"].map(hex));

    // Owner delete: the admin row goes, its recovery codes cascade.
    await withClient(async (sql) => {
      await sql.unsafe(`set role ${OWNER_ROLE}`);
      await sql`delete from public.admin_users where id = ${REMOVED_ID}`;
    });
    expect(await verifiedHashes()).toEqual([hex("e")]);

    const [updated] = await withClient(
      (sql) => sql<{ updatedAt: Date }[]>`
        select updated_at as "updatedAt" from public.admin_users where id = ${ADMIN_ID}
      `,
    );
    expect(updated?.updatedAt.toISOString()).toBe("2026-01-02T00:00:00.000Z");
  });
});
