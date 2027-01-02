import { readFileSync } from "node:fs";

import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));

import {
  confirmMfaEnrollmentDb,
  consumeRecoveryCodeDb,
  getMfaCredentials,
  reencryptMfaSecret,
  recordTotpVerificationDb,
  selfResetMfaAccountDb,
  setPendingMfaSecret,
} from "@/server/auth/mfa-store";
import {
  encryptMfaSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
} from "@/server/auth/totp";
import { generateToken, hashToken } from "@/server/auth/tokens";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import * as schema from "@/server/db/schema";
import { adminUsers, customers, sessions } from "@/server/db/schema";

import { requireTestDatabaseUrl } from "./database-url";
import {
  asApp,
  connectAsOwner,
  expectPgError,
  SQLSTATE,
  type TestTx,
} from "./db";
import { resetData } from "./fixtures";

const TEST_KEY = Buffer.alloc(32, 0x44).toString("base64");
const { db, close } = connectAsOwner();
// Dedicated multi-connection pool for lock-barrier concurrency tests
// (1 lock holder + 2 racing connections = 3 active, max 4 for headroom).
const concurrentClient = postgres(requireTestDatabaseUrl(), {
  max: 4,
  prepare: false,
  onnotice: () => {},
});
const concurrentDb = drizzle(concurrentClient, { schema });

afterAll(async () => {
  await Promise.allSettled([concurrentClient.end(), close()]);
});

beforeEach(async () => {
  await db.execute(
    sql`drop trigger if exists mfa_test_fail_audit on public.admin_audit_log`,
  );
  await db.execute(sql`drop function if exists public.mfa_test_fail_audit()`);
  await resetData(db);
});

const MFA_FUNCTIONS = [
  "mfa_get_credentials",
  "mfa_set_pending_secret",
  "mfa_confirm_enrollment",
  "mfa_record_totp_verification",
  "mfa_consume_recovery_code",
  "mfa_reencrypt_secret",
  "mfa_self_reset_account",
] as const;

async function tenHashes(adminId: string): Promise<string[]> {
  return Promise.all(
    generateRecoveryCodes(10).map((c) => hashRecoveryCode(c, adminId)),
  );
}

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(query)) as unknown as T[];
}

/** Runs `fn` as mm_app and COMMITS so multi-step / concurrent tests observe real state. */
async function asCommittedApp<T>(
  actor: DbActor | null,
  fn: (tx: TestTx) => Promise<T>,
  targetDb = db,
): Promise<T> {
  return targetDb.transaction(async (tx) => {
    await tx.execute(sql`set local role mm_app`);
    if (actor) {
      await tx.execute(actorSettingsQuery(actor));
    }
    return fn(tx);
  });
}

/** Installs a temporary trigger that raises P0001 on matching audit action insert. */
async function withAuditFailure<T>(
  action: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (!/^[a-z0-9._-]+$/.test(action)) {
    throw new Error(`unexpected audit action in test: ${action}`);
  }
  await db.execute(sql`
    create function public.mfa_test_fail_audit() returns trigger
    language plpgsql as $$
    begin
      if new.action = tg_argv[0] then
        raise exception 'injected audit failure for %', new.action using errcode = 'P0001';
      end if;
      return new;
    end $$
  `);
  await db.execute(
    sql.raw(`
      create trigger mfa_test_fail_audit
      before insert on public.admin_audit_log
      for each row execute function public.mfa_test_fail_audit('${action}')
    `),
  );
  try {
    return await fn();
  } finally {
    await db.execute(
      sql`drop trigger if exists mfa_test_fail_audit on public.admin_audit_log`,
    );
    await db.execute(sql`drop function if exists public.mfa_test_fail_audit()`);
  }
}

/**
 * Deterministic PostgreSQL 17 row-lock contention barrier (TST-007):
 * Holds `FOR UPDATE` on the target `admin_users` row on connection 1, launches
 * both racers on separate connections, polls `pg_stat_activity` until both
 * racers are confirmed blocked on `wait_event_type = 'Lock'` inside this DB
 * (verifying visibility of the holder backend and recording blocking diagnostics),
 * then releases the lock. `try/finally` guarantees lock release and settlement
 * of all three transactions even on timeout, assertion failure, or DB error.
 */
async function runLockedRace<T>(
  adminId: string,
  racerA: (tx: TestTx) => Promise<T>,
  racerB: (tx: TestTx) => Promise<T>,
): Promise<[T, T]> {
  let releaseLock: () => void = () => {};
  let lockAcquired: () => void = () => {};
  let failAcquire: (error: unknown) => void = () => {};
  let released = false;

  const acquiredPromise = new Promise<void>((resolve, reject) => {
    lockAcquired = resolve;
    failAcquire = reject;
  });
  const releasePromise = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  const safeRelease = () => {
    if (!released) {
      released = true;
      releaseLock();
    }
  };

  let holderPid: number | null = null;
  let pA: Promise<T> | undefined;
  let pB: Promise<T> | undefined;

  const holderPromise = concurrentDb
    .transaction(async (tx) => {
      const [pidRow] = (await tx.execute(
        sql`select pg_backend_pid()::int as pid`,
      )) as unknown as { pid: number }[];
      holderPid = pidRow?.pid ?? null;
      await tx.execute(
        sql`select id from public.admin_users where id = ${adminId}::uuid for update`,
      );
      lockAcquired();
      await releasePromise;
    })
    .catch((error: unknown) => {
      failAcquire(error);
      throw error;
    });

  let completed = false;
  try {
    await acquiredPromise;
    if (holderPid === null) {
      throw new Error("runLockedRace could not determine lock-holder PID");
    }

    // Verify pg_stat_activity exposes the holder session under this role on PG17.
    const [holderStat] = await rows<{
      pid: number;
      state: string | null;
      backendType: string | null;
    }>(sql`
      select pid, state, backend_type as "backendType"
      from pg_stat_activity
      where pid = ${holderPid}::int
        and datname = current_database()
        and usename = current_user
    `);
    expect(
      holderStat,
      `pg_stat_activity must expose lock-holder backend pid=${holderPid} to current_user on PG17`,
    ).toBeDefined();

    pA = asCommittedApp({ kind: "system" }, racerA, concurrentDb);
    pB = asCommittedApp({ kind: "system" }, racerB, concurrentDb);

    // Attach settlement trackers so an early racer rejection fails fast
    // instead of waiting out the full polling deadline or leaking rejections.
    const earlyFailures: { label: string; error: unknown }[] = [];
    let settledCount = 0;
    const track = <R>(label: string, promise: Promise<R>) => {
      void promise.then(
        () => {
          settledCount += 1;
        },
        (error: unknown) => {
          settledCount += 1;
          earlyFailures.push({ label, error });
        },
      );
    };
    track("racerA", pA);
    track("racerB", pB);

    const deadline = Date.now() + 5_000;
    let waiters = 0;
    let blockedByHolder = 0;
    let lastEvents: string[] = [];
    while (Date.now() < deadline) {
      const failure = earlyFailures[0];
      if (failure) {
        throw new Error(
          `runLockedRace ${failure.label} failed before contention was established`,
          { cause: failure.error },
        );
      }
      if (settledCount > 0) {
        throw new Error(
          `runLockedRace saw ${settledCount} racer(s) finish before lock contention was established`,
        );
      }
      const statRows = await rows<{
        pid: number;
        waitEvent: string | null;
        directlyOrIndirectlyBlocked: boolean;
      }>(sql`
        select
          r.pid,
          r.wait_event as "waitEvent",
          exists (
            select 1
            from pg_stat_activity other
            where other.datname = current_database()
              and other.usename = current_user
              and other.backend_type = 'client backend'
              and other.pid = any(pg_blocking_pids(r.pid))
              and (
                other.pid = ${holderPid}::int
                or ${holderPid}::int = any(pg_blocking_pids(other.pid))
              )
          ) as "directlyOrIndirectlyBlocked"
        from pg_stat_activity r
        where r.datname = current_database()
          and r.usename = current_user
          and r.backend_type = 'client backend'
          and r.state = 'active'
          and r.pid <> pg_backend_pid()
          and r.pid <> ${holderPid}::int
          and r.wait_event_type = 'Lock'
      `);
      waiters = statRows.length;
      blockedByHolder = statRows.filter(
        (row) => row.directlyOrIndirectlyBlocked,
      ).length;
      lastEvents = statRows.map((row) => row.waitEvent ?? "unknown");
      if (waiters >= 2 && blockedByHolder >= 2) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(
      waiters,
      `expected 2 racers queued on wait_event_type='Lock' (saw waiters=${waiters}, blockedByHolder=${blockedByHolder}, events=${lastEvents.join(",")}, holderPid=${holderPid})`,
    ).toBeGreaterThanOrEqual(2);
    expect(
      blockedByHolder,
      `expected both racers blocked directly or transitively by holderPid=${holderPid} (saw blockedByHolder=${blockedByHolder}, events=${lastEvents.join(",")})`,
    ).toBeGreaterThanOrEqual(2);

    safeRelease();
    const [resA, resB] = await Promise.all([pA, pB]);
    await holderPromise;
    completed = true;
    return [resA, resB];
  } finally {
    safeRelease();
    if (!completed) {
      const pending: Promise<unknown>[] = [holderPromise];
      if (pA) pending.push(pA);
      if (pB) pending.push(pB);
      await Promise.allSettled(pending);
    }
  }
}

async function createAccountWithSession(
  email: string,
  {
    role = "admin",
    disabled = false,
  }: { role?: "admin" | "staff"; disabled?: boolean } = {},
) {
  const [customer] = await db
    .insert(customers)
    .values({ email })
    .returning({ id: customers.id });
  if (!customer) throw new Error("customer missing");

  const [admin] = await db
    .insert(adminUsers)
    .values({
      email,
      role,
      customerId: customer.id,
      disabledAt: disabled ? sql`now() - interval '1 minute'` : null,
      createdAt: sql`now() - interval '2 hours'`,
      updatedAt: sql`now() - interval '2 hours'`,
    })
    .returning({ id: adminUsers.id });
  if (!admin) throw new Error("admin missing");

  const tokenHash = hashToken(generateToken());
  await db.insert(sessions).values({
    sessionTokenHash: tokenHash,
    userId: customer.id,
    createdAt: sql`now() - interval '10 minutes'`,
    expires: sql`now() + interval '1 hour'`,
  });
  return { customerId: customer.id, adminId: admin.id, tokenHash };
}

async function enrollAndConfirm(
  adminId: string,
  tokenHash: string,
  step = 100,
): Promise<{ hashes: string[]; encrypted: string }> {
  const encrypted = encryptMfaSecret(generateTotpSecret(), TEST_KEY, adminId);
  const hashes = await tenHashes(adminId);
  expect(
    await asCommittedApp({ kind: "system" }, (tx) =>
      setPendingMfaSecret(tx, {
        adminUserId: adminId,
        secretEncrypted: encrypted,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      }),
    ),
  ).toBe(true);
  expect(
    await asCommittedApp({ kind: "system" }, (tx) =>
      confirmMfaEnrollmentDb(tx, {
        adminUserId: adminId,
        sessionTokenHash: tokenHash,
        step,
        recoveryHashes: hashes,
      }),
    ),
  ).toBe(true);
  return { hashes, encrypted };
}

type AuditEventRow = {
  adminUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  changes: Record<string, unknown>;
};

async function auditEventsFor(entityId: string): Promise<AuditEventRow[]> {
  return rows<AuditEventRow>(sql`
    select
      admin_user_id as "adminUserId",
      actor_role as "actorRole",
      action,
      entity_type as "entityType",
      entity_id as "entityId",
      changes
    from public.admin_audit_log
    where entity_id = ${entityId}::uuid
    order by created_at asc, id asc
  `);
}

async function auditActionsFor(entityId: string): Promise<string[]> {
  const result = await auditEventsFor(entityId);
  return result.map((r) => r.action);
}

type StateSnapshot = {
  twoFactorEnabledAt: string | null;
  twoFactorPendingSecretEncrypted: string | null;
  twoFactorLastStep: string | null;
  primarySessionExists: boolean;
  sessionVerifiedAt: string | null;
  secondarySessionExists: boolean;
  secondarySessionVerifiedAt: string | null;
  sessionCount: number;
  recoveryCount: number;
  recoveryUsedCount: number;
  auditActions: string[];
};

async function captureSnapshot(
  adminId: string,
  customerId: string,
  tokenHash: string,
  secondaryTokenHash?: string,
): Promise<StateSnapshot> {
  const [adminRow] = await rows<{
    twoFactorEnabledAt: string | null;
    twoFactorPendingSecretEncrypted: string | null;
    twoFactorLastStep: string | null;
  }>(sql`
    select
      two_factor_enabled_at::text as "twoFactorEnabledAt",
      two_factor_pending_secret_encrypted as "twoFactorPendingSecretEncrypted",
      two_factor_last_step::text as "twoFactorLastStep"
    from public.admin_users
    where id = ${adminId}::uuid
  `);
  const [sessRow] = await rows<{ sessionVerifiedAt: string | null }>(sql`
    select two_factor_verified_at::text as "sessionVerifiedAt"
    from public.sessions
    where session_token_hash = ${tokenHash}
  `);
  const secondarySessRow = secondaryTokenHash
    ? (
        await rows<{ sessionVerifiedAt: string | null }>(sql`
          select two_factor_verified_at::text as "sessionVerifiedAt"
          from public.sessions
          where session_token_hash = ${secondaryTokenHash}
        `)
      )[0]
    : undefined;
  const [sessCount] = await rows<{ c: number }>(sql`
    select count(*)::int as c from public.sessions where user_id = ${customerId}::uuid
  `);
  const [rcTotal] = await rows<{ c: number }>(sql`
    select count(*)::int as c from public.admin_two_factor_recovery_codes
    where admin_user_id = ${adminId}::uuid
  `);
  const [rcUsed] = await rows<{ c: number }>(sql`
    select count(*)::int as c from public.admin_two_factor_recovery_codes
    where admin_user_id = ${adminId}::uuid and used_at is not null
  `);
  return {
    twoFactorEnabledAt: adminRow?.twoFactorEnabledAt ?? null,
    twoFactorPendingSecretEncrypted:
      adminRow?.twoFactorPendingSecretEncrypted ?? null,
    twoFactorLastStep: adminRow?.twoFactorLastStep ?? null,
    primarySessionExists: sessRow !== undefined,
    sessionVerifiedAt: sessRow?.sessionVerifiedAt ?? null,
    secondarySessionExists: secondarySessRow !== undefined,
    secondarySessionVerifiedAt: secondarySessRow?.sessionVerifiedAt ?? null,
    sessionCount: sessCount?.c ?? 0,
    recoveryCount: rcTotal?.c ?? 0,
    recoveryUsedCount: rcUsed?.c ?? 0,
    auditActions: await auditActionsFor(adminId),
  };
}

describe("admin MFA PostgreSQL 17 security and lifecycle", () => {
  test("verifies PostgreSQL 17 runtime, BYPASSRLS/SUPERUSER owner, and empty search_path", async () => {
    const [ver] = await rows<{ v: number }>(
      sql`select current_setting('server_version_num')::int as v`,
    );
    expect(ver?.v ?? 0).toBeGreaterThanOrEqual(170000);

    const owners = await rows<{
      proname: string;
      prosecdef: boolean;
      rolsuper: boolean;
      rolbypassrls: boolean;
      proconfig: string[] | null;
    }>(sql`
      select p.proname, p.prosecdef, r.rolsuper, r.rolbypassrls, p.proconfig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      join pg_roles r on r.oid = p.proowner
      where n.nspname = 'public' and p.proname like 'mfa_%'
      order by p.proname
    `);
    expect(owners.map((o) => o.proname)).toEqual([...MFA_FUNCTIONS].sort());
    for (const fn of owners) {
      expect(fn.prosecdef, fn.proname).toBe(true);
      expect(fn.rolsuper || fn.rolbypassrls, `${fn.proname} owner`).toBe(true);
      // TST-002: PostgreSQL serializes SET search_path = '' as 'search_path=""'.
      const searchPaths = (fn.proconfig ?? []).filter((entry) =>
        entry.startsWith("search_path="),
      );
      expect(searchPaths, `${fn.proname} search_path`).toEqual([
        'search_path=""',
      ]);
    }
  });

  test("effective PostgreSQL catalog ACLs restrict MFA functions and tables (TST-001, TST-003)", async () => {
    // TST-001: Inspect aclexplode(coalesce(proacl, acldefault('f', proowner)))
    // for pseudo-role PUBLIC (grantee = 0) instead of invalid role name 'public'.
    const procs = await rows<{
      signature: string;
      publicExec: boolean;
      mmAppExec: boolean;
    }>(sql`
      select
        p.oid::regprocedure::text as signature,
        exists (
          select 1
          from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        ) as "publicExec",
        has_function_privilege('mm_app', p.oid, 'EXECUTE') as "mmAppExec"
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'mfa_%'
      order by 1
    `);
    expect(procs).toHaveLength(MFA_FUNCTIONS.length);
    for (const proc of procs) {
      expect(proc.publicExec, `${proc.signature} PUBLIC`).toBe(false);
      expect(proc.mmAppExec, `${proc.signature} mm_app`).toBe(true);
    }

    // No stale mfa_reset_account overload exists.
    const stale = await rows<{ count: number }>(sql`
      select count(*)::int as count
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'mfa_reset_account'
    `);
    expect(stale[0]?.count).toBe(0);

    // Require anon and authenticated roles to exist (created by global-setup.ts)
    // so missing roles can never silently pass.
    for (const role of ["anon", "authenticated"]) {
      const [exists] = await rows<{ ok: boolean }>(
        sql`select exists(select 1 from pg_roles where rolname = ${role}) as ok`,
      );
      expect(exists?.ok, `${role} role must exist in integration DB`).toBe(
        true,
      );
      const leaks = await rows<{ signature: string }>(sql`
        select p.oid::regprocedure::text as signature
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like 'mfa_%'
          and has_function_privilege(${role}, p.oid, 'EXECUTE')
      `);
      expect(leaks, `${role} function leaks`).toEqual([]);
    }

    // Verify no table-level grants for mm_app on admin_users or recovery codes.
    const tableGrants = await rows<{
      table_name: string;
      privilege_type: string;
    }>(sql`
      select table_name, privilege_type
      from information_schema.role_table_grants
      where grantee = 'mm_app'
        and table_schema = 'public'
        and table_name in ('admin_users', 'admin_two_factor_recovery_codes')
    `);
    expect(tableGrants).toEqual([]);

    // Verify exact allowed column privileges on admin_users (no MFA secret/step columns).
    const cols = await rows<{
      column_name: string;
      privilege_type: string;
    }>(sql`
      select column_name, privilege_type
      from information_schema.column_privileges
      where grantee = 'mm_app'
        and table_schema = 'public'
        and table_name = 'admin_users'
      order by privilege_type, column_name
    `);
    const byPriv = (priv: string) =>
      cols.filter((c) => c.privilege_type === priv).map((c) => c.column_name);
    expect(byPriv("INSERT")).toEqual([
      "customer_id",
      "disabled_at",
      "email",
      "role",
    ]);
    expect(byPriv("UPDATE")).toEqual([
      "customer_id",
      "disabled_at",
      "email",
      "role",
      "updated_at",
    ]);
    expect(byPriv("SELECT")).toEqual([
      "created_at",
      "customer_id",
      "disabled_at",
      "email",
      "id",
      "role",
      "two_factor_enabled_at",
      "updated_at",
    ]);

    // Direct DML attempts fail with insufficient_privilege.
    const { adminId } = await createAccountWithSession("mfa-acl@example.test");
    await expectPgError(
      asApp(db, { kind: "admin", adminUserId: adminId }, (tx) =>
        tx.execute(sql`
          insert into admin_users (email, role, two_factor_enabled_at)
          values ('evil@example.test', 'admin', now())
        `),
      ),
      SQLSTATE.insufficientPrivilege,
    );
    await expectPgError(
      asApp(db, { kind: "admin", adminUserId: adminId }, (tx) =>
        tx.execute(sql`
          update admin_users set two_factor_enabled_at = now() where id = ${adminId}::uuid
        `),
      ),
      SQLSTATE.insufficientPrivilege,
    );
    await expectPgError(
      asApp(db, { kind: "system" }, (tx) =>
        tx.execute(sql`select * from admin_two_factor_recovery_codes`),
      ),
      SQLSTATE.insufficientPrivilege,
    );
  });

  test("migration 0008 alone revokes Supabase default function and table grants (TST-003 isolation)", async () => {
    const migrationSql = readFileSync(
      "src/server/db/migrations/0008_admin_mfa.sql",
      "utf8",
    );
    const statements = migrationSql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    expect(statements.length).toBeGreaterThan(0);

    class IsolatedRollback extends Error {}
    try {
      await db.transaction(async (tx) => {
        const txRows = async <T>(query: ReturnType<typeof sql>): Promise<T[]> =>
          (await tx.execute(query)) as unknown as T[];

        // Require anon and authenticated roles so missing roles can never pass.
        for (const role of ["anon", "authenticated"]) {
          const [exists] = await txRows<{ ok: boolean }>(
            sql`select exists(select 1 from pg_roles where rolname = ${role}) as ok`,
          );
          expect(exists?.ok, `${role} role must exist in integration DB`).toBe(
            true,
          );
        }

        // Remove only the objects created by migration 0008 inside this
        // rolled-back transaction so we replay 0008 against live default grants.
        await tx.execute(
          sql`drop function "public"."mfa_get_credentials"(uuid, text)`,
        );
        await tx.execute(
          sql`drop function "public"."mfa_set_pending_secret"(uuid, text, timestamp with time zone)`,
        );
        await tx.execute(
          sql`drop function "public"."mfa_confirm_enrollment"(uuid, text, bigint, text[])`,
        );
        await tx.execute(
          sql`drop function "public"."mfa_record_totp_verification"(uuid, text, bigint)`,
        );
        await tx.execute(
          sql`drop function "public"."mfa_consume_recovery_code"(uuid, text, text)`,
        );
        await tx.execute(
          sql`drop function "public"."mfa_self_reset_account"(uuid, text, text, bigint, text)`,
        );
        await tx.execute(
          sql`drop table "public"."admin_two_factor_recovery_codes"`,
        );
        await tx.execute(sql`
          alter table "public"."admin_users"
            drop column "two_factor_pending_secret_encrypted",
            drop column "two_factor_pending_expires_at",
            drop column "two_factor_last_step"
        `);

        // Re-apply Supabase-like default grants IMMEDIATELY before 0008 runs,
        // bypassing the earlier revocations from migration 0002.
        await tx.execute(
          sql`grant usage on schema public to anon, authenticated`,
        );
        await tx.execute(
          sql`alter default privileges in schema public grant all on tables to anon, authenticated`,
        );
        await tx.execute(
          sql`alter default privileges in schema public grant all on sequences to anon, authenticated`,
        );
        await tx.execute(
          sql`alter default privileges in schema public grant all on functions to anon, authenticated`,
        );

        // Positive control: prove default grants actually expose a newly created
        // function to PUBLIC, anon, and authenticated before 0008 runs.
        await tx.execute(
          sql`create function "public"."__mfa_grant_canary"() returns boolean language sql as $$ select true $$`,
        );
        const [canary] = await txRows<{
          publicExec: boolean;
          anonExec: boolean;
          authExec: boolean;
        }>(sql`
          select
            exists (
              select 1
              from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where a.grantee = 0 and a.privilege_type = 'EXECUTE'
            ) as "publicExec",
            has_function_privilege('anon', p.oid, 'EXECUTE') as "anonExec",
            has_function_privilege('authenticated', p.oid, 'EXECUTE') as "authExec"
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = '__mfa_grant_canary'
        `);
        expect(canary).toEqual({
          publicExec: true,
          anonExec: true,
          authExec: true,
        });
        await tx.execute(sql`drop function "public"."__mfa_grant_canary"()`);

        // Replay exact migration 0008 SQL verbatim.
        for (const statement of statements) {
          await tx.execute(sql.raw(statement));
        }

        // Verify migration 0008 itself revoked PUBLIC, anon, and authenticated
        // EXECUTE on every MFA function while granting mm_app.
        const procs = await txRows<{
          proname: string;
          publicExec: boolean;
          anonExec: boolean;
          authExec: boolean;
          mmAppExec: boolean;
        }>(sql`
          select
            p.proname,
            exists (
              select 1
              from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where a.grantee = 0 and a.privilege_type = 'EXECUTE'
            ) as "publicExec",
            has_function_privilege('anon', p.oid, 'EXECUTE') as "anonExec",
            has_function_privilege('authenticated', p.oid, 'EXECUTE') as "authExec",
            has_function_privilege('mm_app', p.oid, 'EXECUTE') as "mmAppExec"
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname like 'mfa_%'
          order by p.proname
        `);
        expect(procs.map((p) => p.proname)).toEqual([...MFA_FUNCTIONS].sort());
        for (const proc of procs) {
          expect(proc.publicExec, `${proc.proname} PUBLIC`).toBe(false);
          expect(proc.anonExec, `${proc.proname} anon`).toBe(false);
          expect(proc.authExec, `${proc.proname} authenticated`).toBe(false);
          expect(proc.mmAppExec, `${proc.proname} mm_app`).toBe(true);
        }

        // Verify migration 0008 also revoked default table grants on recovery codes.
        const [tablePrivs] = await txRows<{
          publicPriv: boolean;
          anonPriv: boolean;
          authPriv: boolean;
          mmAppPriv: boolean;
        }>(sql`
          select
            exists (
              select 1
              from pg_class c
              join pg_namespace n on n.oid = c.relnamespace
              cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
              where n.nspname = 'public'
                and c.relname = 'admin_two_factor_recovery_codes'
                and a.grantee = 0
            ) as "publicPriv",
            has_table_privilege('anon', 'public.admin_two_factor_recovery_codes', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as "anonPriv",
            has_table_privilege('authenticated', 'public.admin_two_factor_recovery_codes', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as "authPriv",
            has_table_privilege('mm_app', 'public.admin_two_factor_recovery_codes', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as "mmAppPriv"
        `);
        expect(tablePrivs).toEqual({
          publicPriv: false,
          anonPriv: false,
          authPriv: false,
          mmAppPriv: false,
        });

        throw new IsolatedRollback();
      });
    } catch (error) {
      if (!(error instanceof IsolatedRollback)) {
        throw error;
      }
    }
  });

  test("all six SECURITY DEFINER functions reject missing and unauthorized actors with zero mutation (TST-008)", async () => {
    const { adminId, customerId, tokenHash } = await createAccountWithSession(
      "mfa-actor@example.test",
    );
    const encrypted = encryptMfaSecret(generateTotpSecret(), TEST_KEY, adminId);
    const hashes = await tenHashes(adminId);
    const before = await captureSnapshot(adminId, customerId, tokenHash);
    const unauthorizedActors: (DbActor | null)[] = [
      null,
      { kind: "public" },
      { kind: "customer", customerId },
      { kind: "staff", adminUserId: adminId },
      { kind: "admin", adminUserId: adminId },
    ];

    for (const actor of unauthorizedActors) {
      await expectPgError(
        asApp(db, actor, (tx) => getMfaCredentials(tx, adminId, tokenHash)),
        SQLSTATE.insufficientPrivilege,
      );
      await expectPgError(
        asApp(db, actor, (tx) =>
          reencryptMfaSecret(tx, {
            adminUserId: adminId,
            sessionTokenHash: tokenHash,
            expectedSecretEncrypted: encrypted,
            replacementSecretEncrypted: encrypted,
          }),
        ),
        SQLSTATE.insufficientPrivilege,
      );
      await expectPgError(
        asApp(db, actor, (tx) =>
          setPendingMfaSecret(tx, {
            adminUserId: adminId,
            secretEncrypted: encrypted,
            expiresAt: new Date(Date.now() + 15 * 60 * 1000),
          }),
        ),
        SQLSTATE.insufficientPrivilege,
      );
      await expectPgError(
        asApp(db, actor, (tx) =>
          confirmMfaEnrollmentDb(tx, {
            adminUserId: adminId,
            sessionTokenHash: tokenHash,
            step: 100,
            recoveryHashes: hashes,
          }),
        ),
        SQLSTATE.insufficientPrivilege,
      );
      await expectPgError(
        asApp(db, actor, (tx) =>
          recordTotpVerificationDb(tx, {
            adminUserId: adminId,
            sessionTokenHash: tokenHash,
            step: 101,
          }),
        ),
        SQLSTATE.insufficientPrivilege,
      );
      await expectPgError(
        asApp(db, actor, (tx) =>
          consumeRecoveryCodeDb(tx, {
            adminUserId: adminId,
            sessionTokenHash: tokenHash,
            codeHash: hashes[0] ?? "a".repeat(64),
          }),
        ),
        SQLSTATE.insufficientPrivilege,
      );
      await expectPgError(
        asApp(db, actor, (tx) =>
          selfResetMfaAccountDb(tx, {
            adminUserId: adminId,
            sessionTokenHash: tokenHash,
            method: "totp",
            step: 102,
          }),
        ),
        SQLSTATE.insufficientPrivilege,
      );
    }

    const after = await captureSnapshot(adminId, customerId, tokenHash);
    expect(after).toEqual(before);
    expect(after.auditActions).toEqual([]);
  });

  test("mandatory audit failure rolls back every state field across all four mutators (TST-005)", async () => {
    const { adminId, customerId, tokenHash } = await createAccountWithSession(
      "mfa-atomic@example.test",
    );
    const encrypted = encryptMfaSecret(generateTotpSecret(), TEST_KEY, adminId);
    const hashes = await tenHashes(adminId);
    const firstHash = hashes[0];
    if (!firstHash) throw new Error("missing recovery hash");

    await asCommittedApp({ kind: "system" }, (tx) =>
      setPendingMfaSecret(tx, {
        adminUserId: adminId,
        secretEncrypted: encrypted,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      }),
    );

    // 1. Confirm enrollment audit failure -> exact snapshot unchanged.
    const beforeConfirm = await captureSnapshot(adminId, customerId, tokenHash);
    await withAuditFailure("mfa.enroll_confirmed", async () => {
      await expectPgError(
        asCommittedApp({ kind: "system" }, (tx) =>
          confirmMfaEnrollmentDb(tx, {
            adminUserId: adminId,
            sessionTokenHash: tokenHash,
            step: 100,
            recoveryHashes: hashes,
          }),
        ),
        "P0001",
      );
    });
    expect(await captureSnapshot(adminId, customerId, tokenHash)).toEqual(
      beforeConfirm,
    );

    // Confirm cleanly to prepare tests 2–4.
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        confirmMfaEnrollmentDb(tx, {
          adminUserId: adminId,
          sessionTokenHash: tokenHash,
          step: 100,
          recoveryHashes: hashes,
        }),
      ),
    ).toBe(true);

    // 2. TOTP verify audit failure -> last_step, sessionVerifiedAt, and audit unchanged.
    const beforeVerify = await captureSnapshot(adminId, customerId, tokenHash);
    await withAuditFailure("mfa.verify_succeeded", async () => {
      await expectPgError(
        asCommittedApp({ kind: "system" }, (tx) =>
          recordTotpVerificationDb(tx, {
            adminUserId: adminId,
            sessionTokenHash: tokenHash,
            step: 101,
          }),
        ),
        "P0001",
      );
    });
    expect(await captureSnapshot(adminId, customerId, tokenHash)).toEqual(
      beforeVerify,
    );

    // 3. Recovery code audit failure -> recovery used_at, sessionVerifiedAt, and audit unchanged.
    const beforeRecovery = await captureSnapshot(
      adminId,
      customerId,
      tokenHash,
    );
    await withAuditFailure("mfa.recovery_used", async () => {
      await expectPgError(
        asCommittedApp({ kind: "system" }, (tx) =>
          consumeRecoveryCodeDb(tx, {
            adminUserId: adminId,
            sessionTokenHash: tokenHash,
            codeHash: firstHash,
          }),
        ),
        "P0001",
      );
    });
    expect(await captureSnapshot(adminId, customerId, tokenHash)).toEqual(
      beforeRecovery,
    );

    // 4. Self-reset audit failure -> MFA, all 10 codes, session, and audit unchanged.
    const beforeReset = await captureSnapshot(adminId, customerId, tokenHash);
    await withAuditFailure("mfa.reset", async () => {
      await expectPgError(
        asCommittedApp({ kind: "system" }, (tx) =>
          selfResetMfaAccountDb(tx, {
            adminUserId: adminId,
            sessionTokenHash: tokenHash,
            method: "totp",
            step: 102,
          }),
        ),
        "P0001",
      );
    });
    const afterFailedReset = await captureSnapshot(
      adminId,
      customerId,
      tokenHash,
    );
    expect(afterFailedReset).toEqual(beforeReset);
    expect(afterFailedReset.recoveryCount).toBe(10);
    expect(afterFailedReset.sessionCount).toBe(1);
  });

  test("mfa_confirm_enrollment rejects all invalid recovery-hash arrays and accepts exact 10", async () => {
    const { adminId, customerId, tokenHash } = await createAccountWithSession(
      "mfa-hashes@example.test",
    );
    await asCommittedApp({ kind: "system" }, (tx) =>
      setPendingMfaSecret(tx, {
        adminUserId: adminId,
        secretEncrypted: encryptMfaSecret(
          generateTotpSecret(),
          TEST_KEY,
          adminId,
        ),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      }),
    );

    const beforeInvalid = await captureSnapshot(adminId, customerId, tokenHash);
    const valid = await tenHashes(adminId);
    const first = valid[0] ?? "a".repeat(64);
    const extra = await hashRecoveryCode(
      generateRecoveryCodes(1)[0] ?? "",
      adminId,
    );
    const badLiterals: string[] = [
      "{}",
      `{${first}}`,
      `{${valid.slice(0, 9).join(",")}}`,
      `{${[...valid, extra].join(",")}}`,
      `{${valid.map((h, i) => (i === 1 ? first : h)).join(",")}}`,
      `{${valid.map((h, i) => (i === 0 ? "NULL" : h)).join(",")}}`,
      `{${valid.map((h, i) => (i === 0 ? "a".repeat(63) : h)).join(",")}}`,
      `{${valid.map((h, i) => (i === 0 ? "a".repeat(65) : h)).join(",")}}`,
      `{${valid.map((h, i) => (i === 0 ? first.toUpperCase() : h)).join(",")}}`,
      `{${valid.map((h, i) => (i === 0 ? `${"a".repeat(63)}g` : h)).join(",")}}`,
      `{{${valid.slice(0, 5).join(",")}},{${valid.slice(5).join(",")}}}`,
    ];

    for (const literal of badLiterals) {
      const [res] = await asCommittedApp({ kind: "system" }, (tx) =>
        tx.execute(
          sql`select public.mfa_confirm_enrollment(${adminId}::uuid, ${tokenHash}, 100::bigint, ${literal}::text[]) as ok`,
        ),
      ).then((r) => r as unknown as { ok: boolean }[]);
      expect(res?.ok, literal).toBe(false);
    }

    const [nullRes] = await asCommittedApp({ kind: "system" }, (tx) =>
      tx.execute(
        sql`select public.mfa_confirm_enrollment(${adminId}::uuid, ${tokenHash}, 100::bigint, NULL::text[]) as ok`,
      ),
    ).then((r) => r as unknown as { ok: boolean }[]);
    expect(nullRes?.ok).toBe(false);

    expect(await captureSnapshot(adminId, customerId, tokenHash)).toEqual(
      beforeInvalid,
    );

    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        confirmMfaEnrollmentDb(tx, {
          adminUserId: adminId,
          sessionTokenHash: tokenHash,
          step: 100,
          recoveryHashes: valid,
        }),
      ),
    ).toBe(true);
    const afterValid = await captureSnapshot(adminId, customerId, tokenHash);
    expect(afterValid.recoveryCount).toBe(10);
    expect(afterValid.auditActions).toEqual(["mfa.enroll_confirmed"]);
  });

  test("recovery-code replay is rejected while MFA and session remain active (TST-004)", async () => {
    const admin = await createAccountWithSession("mfa-replay@example.test", {
      role: "admin",
    });
    const { hashes } = await enrollAndConfirm(
      admin.adminId,
      admin.tokenHash,
      100,
    );
    const firstHash = hashes[0];
    if (!firstHash) throw new Error("missing recovery hash");

    // First consumption succeeds while MFA and session remain active.
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        consumeRecoveryCodeDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          codeHash: firstHash,
        }),
      ),
    ).toBe(true);

    // Exact same recovery hash fails while MFA and session remain enabled & valid.
    const beforeReplay = await captureSnapshot(
      admin.adminId,
      admin.customerId,
      admin.tokenHash,
    );
    expect(beforeReplay.twoFactorEnabledAt).not.toBeNull();
    expect(beforeReplay.sessionVerifiedAt).not.toBeNull();
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        consumeRecoveryCodeDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          codeHash: firstHash,
        }),
      ),
    ).toBe(false);
    // Self-reset using the already-consumed recovery code also fails while active.
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        selfResetMfaAccountDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          method: "recovery",
          codeHash: firstHash,
        }),
      ),
    ).toBe(false);

    const afterReplay = await captureSnapshot(
      admin.adminId,
      admin.customerId,
      admin.tokenHash,
    );
    expect(afterReplay).toEqual(beforeReplay);
    expect(afterReplay.auditActions).toEqual([
      "mfa.enroll_confirmed",
      "mfa.recovery_used",
    ]);
  });

  test("mfa_self_reset_account rejections cause zero side effects and enforce role/status/method (TST-006)", async () => {
    const admin = await createAccountWithSession("mfa-adm@example.test", {
      role: "admin",
    });
    const staff = await createAccountWithSession("mfa-stf@example.test", {
      role: "staff",
    });
    const disabled = await createAccountWithSession("mfa-dis@example.test", {
      role: "admin",
    });
    await enrollAndConfirm(admin.adminId, admin.tokenHash, 100);
    await enrollAndConfirm(staff.adminId, staff.tokenHash, 100);
    await enrollAndConfirm(disabled.adminId, disabled.tokenHash, 100);

    const secondTokenHash = hashToken(generateToken());
    await db.insert(sessions).values({
      sessionTokenHash: secondTokenHash,
      userId: admin.customerId,
      createdAt: sql`clock_timestamp()`,
      expires: sql`clock_timestamp() + interval '1 hour'`,
    });
    await db
      .update(adminUsers)
      .set({ disabledAt: sql`clock_timestamp()` })
      .where(sql`id = ${disabled.adminId}::uuid`);

    const beforeAdmin = await captureSnapshot(
      admin.adminId,
      admin.customerId,
      admin.tokenHash,
      secondTokenHash,
    );
    expect(beforeAdmin.primarySessionExists).toBe(true);
    expect(beforeAdmin.sessionVerifiedAt).not.toBeNull();
    expect(beforeAdmin.secondarySessionExists).toBe(true);
    expect(beforeAdmin.secondarySessionVerifiedAt).toBeNull();
    const beforeStaff = await captureSnapshot(
      staff.adminId,
      staff.customerId,
      staff.tokenHash,
    );
    const beforeDisabled = await captureSnapshot(
      disabled.adminId,
      disabled.customerId,
      disabled.tokenHash,
    );

    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        selfResetMfaAccountDb(tx, {
          adminUserId: staff.adminId,
          sessionTokenHash: staff.tokenHash,
          method: "totp",
          step: 105,
        }),
      ),
    ).toBe(false);
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        selfResetMfaAccountDb(tx, {
          adminUserId: disabled.adminId,
          sessionTokenHash: disabled.tokenHash,
          method: "totp",
          step: 105,
        }),
      ),
    ).toBe(false);
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        selfResetMfaAccountDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: secondTokenHash,
          method: "totp",
          step: 105,
        }),
      ),
    ).toBe(false);
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        selfResetMfaAccountDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          method: "totp",
          step: 100,
        }),
      ),
    ).toBe(false);
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        selfResetMfaAccountDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: staff.tokenHash,
          method: "totp",
          step: 105,
        }),
      ),
    ).toBe(false);

    for (const badMethod of ["magic", "owner"]) {
      await expectPgError(
        asCommittedApp({ kind: "system" }, (tx) =>
          tx.execute(sql`
            select public.mfa_self_reset_account(${admin.adminId}::uuid, ${admin.tokenHash}, ${badMethod}, 105::bigint, NULL::text)
          `),
        ),
        "22023",
      );
    }

    // Direct anon / authenticated execution must fail with 42501.
    for (const role of ["anon", "authenticated"]) {
      const [exists] = await rows<{ ok: boolean }>(
        sql`select exists(select 1 from pg_roles where rolname = ${role}) as ok`,
      );
      expect(exists?.ok, `${role} role must exist`).toBe(true);
      await expectPgError(
        db.transaction(async (tx) => {
          await tx.execute(sql.raw(`set local role ${role}`));
          await tx.execute(sql`select set_config('app.actor', 'system', true)`);
          await tx.execute(sql`
            select public.mfa_self_reset_account(${admin.adminId}::uuid, ${admin.tokenHash}, 'totp', 105::bigint, NULL::text)
          `);
        }),
        SQLSTATE.insufficientPrivilege,
      );
    }

    // Assert zero state mutation across all three accounts and both admin
    // sessions (primary verified + secondary unverified) after rejections.
    expect(
      await captureSnapshot(
        admin.adminId,
        admin.customerId,
        admin.tokenHash,
        secondTokenHash,
      ),
    ).toEqual(beforeAdmin);
    expect(
      await captureSnapshot(staff.adminId, staff.customerId, staff.tokenHash),
    ).toEqual(beforeStaff);
    expect(
      await captureSnapshot(
        disabled.adminId,
        disabled.customerId,
        disabled.tokenHash,
      ),
    ).toEqual(beforeDisabled);

    // Deterministic row-lock contention race for self-reset (TST-007).
    const [r1, r2] = await runLockedRace(
      admin.adminId,
      (tx) =>
        selfResetMfaAccountDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          method: "totp",
          step: 105,
        }),
      (tx) =>
        selfResetMfaAccountDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          method: "totp",
          step: 105,
        }),
    );
    expect([r1, r2].filter(Boolean)).toHaveLength(1);
    const afterReset = await captureSnapshot(
      admin.adminId,
      admin.customerId,
      admin.tokenHash,
    );
    expect(afterReset.twoFactorEnabledAt).toBeNull();
    expect(afterReset.recoveryCount).toBe(0);
    expect(afterReset.sessionCount).toBe(0);
    expect(afterReset.auditActions).toEqual([
      "mfa.enroll_confirmed",
      "mfa.reset",
    ]);

    // Recovery-code reset path also succeeds cleanly on a fresh enrollment.
    const recoverySession = hashToken(generateToken());
    await db.insert(sessions).values({
      sessionTokenHash: recoverySession,
      userId: admin.customerId,
      createdAt: sql`clock_timestamp()`,
      expires: sql`clock_timestamp() + interval '1 hour'`,
    });
    const reEnrolled = await enrollAndConfirm(
      admin.adminId,
      recoverySession,
      1,
    );
    const rcHash = reEnrolled.hashes[0];
    if (!rcHash) throw new Error("missing recovery hash");
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        selfResetMfaAccountDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: recoverySession,
          method: "recovery",
          codeHash: rcHash,
        }),
      ),
    ).toBe(true);
    const afterRcReset = await captureSnapshot(
      admin.adminId,
      admin.customerId,
      recoverySession,
    );
    expect(afterRcReset.twoFactorEnabledAt).toBeNull();
    expect(afterRcReset.recoveryCount).toBe(0);
    expect(afterRcReset.sessionCount).toBe(0);
    const rcAuditEvents = await auditEventsFor(admin.adminId);
    expect(rcAuditEvents).toHaveLength(4);
    expect(rcAuditEvents).toEqual([
      {
        adminUserId: admin.adminId,
        actorRole: "admin",
        action: "mfa.enroll_confirmed",
        entityType: "admin_user",
        entityId: admin.adminId,
        changes: { recoveryCodeCount: 10 },
      },
      {
        adminUserId: admin.adminId,
        actorRole: "admin",
        action: "mfa.reset",
        entityType: "admin_user",
        entityId: admin.adminId,
        changes: { method: "totp" },
      },
      {
        adminUserId: admin.adminId,
        actorRole: "admin",
        action: "mfa.enroll_confirmed",
        entityType: "admin_user",
        entityId: admin.adminId,
        changes: { recoveryCodeCount: 10 },
      },
      {
        adminUserId: admin.adminId,
        actorRole: "admin",
        action: "mfa.reset",
        entityType: "admin_user",
        entityId: admin.adminId,
        changes: { method: "recovery" },
      },
    ]);
  });

  test("deterministic locked race for recovery-code consumption allows only one winner (TST-007)", async () => {
    const admin = await createAccountWithSession("mfa-race@example.test", {
      role: "admin",
    });
    const { hashes } = await enrollAndConfirm(
      admin.adminId,
      admin.tokenHash,
      100,
    );
    const firstHash = hashes[0];
    if (!firstHash) throw new Error("missing hash");

    const [r1, r2] = await runLockedRace(
      admin.adminId,
      (tx) =>
        consumeRecoveryCodeDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          codeHash: firstHash,
        }),
      (tx) =>
        consumeRecoveryCodeDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          codeHash: firstHash,
        }),
    );
    expect([r1, r2].filter(Boolean)).toHaveLength(1);
    const after = await captureSnapshot(
      admin.adminId,
      admin.customerId,
      admin.tokenHash,
    );
    expect(after.recoveryUsedCount).toBe(1);
    expect(after.auditActions).toEqual([
      "mfa.enroll_confirmed",
      "mfa.recovery_used",
    ]);
  });
});

describe("0009_admin_mfa_hardening", () => {
  test("the access-change trigger is SECURITY DEFINER, owned by a privileged role, and not executable by app roles", async () => {
    const triggers = await rows<{
      tgname: string;
      prosecdef: boolean;
      privileged: boolean;
      searchPaths: string[] | null;
      definition: string;
      appCanExecute: boolean;
      publicCanExecute: boolean;
    }>(sql`
      select t.tgname, p.prosecdef,
        (r.rolsuper or r.rolbypassrls) as privileged,
        p.proconfig as "searchPaths",
        pg_get_triggerdef(t.oid) as definition,
        has_function_privilege('mm_app', p.oid, 'EXECUTE') as "appCanExecute",
        has_function_privilege('public', p.oid, 'EXECUTE') as "publicCanExecute"
      from pg_trigger t
      join pg_proc p on p.oid = t.tgfoid
      join pg_roles r on r.oid = p.proowner
      where t.tgrelid = 'public.admin_users'::regclass
        and not t.tgisinternal
        and t.tgname like '%clears_mfa'
    `);
    expect(triggers).toHaveLength(1);
    const trg = triggers[0];
    if (!trg) throw new Error("missing trigger row");
    expect(trg.prosecdef).toBe(true);
    expect(trg.privileged).toBe(true);
    expect(trg.searchPaths ?? []).toContain('search_path=""');
    expect(trg.tgname).toBe("admin_users_access_change_clears_mfa");
    expect(trg.definition).toContain(
      "AFTER DELETE OR UPDATE ON public.admin_users FOR EACH ROW",
    );
    expect(trg.appCanExecute).toBe(false);
    expect(trg.publicCanExecute).toBe(false);
  });

  test("changing an admin's role clears their sessions' MFA verification; a same-role update does not", async () => {
    const admin = await createAccountWithSession("mfa-role@example.test");
    await enrollAndConfirm(admin.adminId, admin.tokenHash, 100);
    const verified = await captureSnapshot(
      admin.adminId,
      admin.customerId,
      admin.tokenHash,
    );
    expect(verified.sessionVerifiedAt).not.toBeNull();

    await db.execute(
      sql`update public.admin_users set role = 'staff' where id = ${admin.adminId}::uuid`,
    );
    expect(
      (await captureSnapshot(admin.adminId, admin.customerId, admin.tokenHash))
        .sessionVerifiedAt,
    ).toBeNull();

    // Re-verify, then an update that leaves the role unchanged keeps it.
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        recordTotpVerificationDb(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          step: 101,
        }),
      ),
    ).toBe(true);
    await db.execute(
      sql`update public.admin_users set role = 'staff', updated_at = updated_at where id = ${admin.adminId}::uuid`,
    );
    expect(
      (await captureSnapshot(admin.adminId, admin.customerId, admin.tokenHash))
        .sessionVerifiedAt,
    ).not.toBeNull();
  });

  test("mfa_get_credentials answers only for a live session of the target admin's own customer", async () => {
    const admin = await createAccountWithSession("mfa-narrow-a@example.test");
    const other = await createAccountWithSession("mfa-narrow-b@example.test");
    const encrypted = encryptMfaSecret(
      generateTotpSecret(),
      TEST_KEY,
      admin.adminId,
    );
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        setPendingMfaSecret(tx, {
          adminUserId: admin.adminId,
          secretEncrypted: encrypted,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        }),
      ),
    ).toBe(true);

    // The admin's own session reads the pending envelope.
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        getMfaCredentials(tx, admin.adminId, admin.tokenHash),
      ),
    ).toMatchObject({ twoFactorPendingSecretEncrypted: encrypted });

    // A system actor cannot read another admin's ciphertext with its own
    // session hash, nor this admin's row with someone else's hash.
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        getMfaCredentials(tx, other.adminId, admin.tokenHash),
      ),
    ).toBeNull();
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        getMfaCredentials(tx, admin.adminId, other.tokenHash),
      ),
    ).toBeNull();
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        getMfaCredentials(tx, admin.adminId, hashToken(generateToken())),
      ),
    ).toBeNull();
  });

  test("mfa_reencrypt_secret swaps the envelope only through a verified session of the same admin", async () => {
    const admin = await createAccountWithSession("mfa-reenc@example.test");
    const { encrypted } = await enrollAndConfirm(
      admin.adminId,
      admin.tokenHash,
      100,
    );
    const replacement = encryptMfaSecret(
      generateTotpSecret(),
      TEST_KEY,
      admin.adminId,
    );

    const before = await captureSnapshot(
      admin.adminId,
      admin.customerId,
      admin.tokenHash,
    );
    // A wrong expected envelope changes nothing and writes no audit row.
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        reencryptMfaSecret(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          expectedSecretEncrypted: "v3:0000000000000000:AAAA:BBBB:CCCC",
          replacementSecretEncrypted: replacement,
        }),
      ),
    ).toBe(false);
    expect(
      await captureSnapshot(admin.adminId, admin.customerId, admin.tokenHash),
    ).toEqual(before);

    // An unverified second session of the same admin cannot re-encrypt.
    const secondHash = hashToken(generateToken());
    await db.insert(sessions).values({
      sessionTokenHash: secondHash,
      userId: admin.customerId,
      createdAt: sql`clock_timestamp()`,
      expires: sql`clock_timestamp() + interval '1 hour'`,
    });
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        reencryptMfaSecret(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: secondHash,
          expectedSecretEncrypted: encrypted,
          replacementSecretEncrypted: replacement,
        }),
      ),
    ).toBe(false);

    // The verified session re-encrypts and the audit is written atomically.
    expect(
      await asCommittedApp({ kind: "system" }, (tx) =>
        reencryptMfaSecret(tx, {
          adminUserId: admin.adminId,
          sessionTokenHash: admin.tokenHash,
          expectedSecretEncrypted: encrypted,
          replacementSecretEncrypted: replacement,
        }),
      ),
    ).toBe(true);
    const [row] = await rows<{ secret: string | null }>(sql`
      select two_factor_secret_encrypted as secret
      from public.admin_users
      where id = ${admin.adminId}::uuid
    `);
    expect(row?.secret).toBe(replacement);
    expect(await auditActionsFor(admin.adminId)).toEqual([
      "mfa.enroll_confirmed",
      "mfa.secret_reencrypted",
    ]);
  });
});
