import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import {
  requireAdmin,
  requireCustomer,
  requirePrivilegedIdentity,
  requireStaffOrAdmin,
} from "@/server/auth/guards";
import {
  ForbiddenError,
  MfaRequiredError,
  UnauthenticatedError,
} from "@/server/auth/errors";
import { generateToken, hashToken } from "@/server/auth/tokens";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import { withDbActor } from "@/server/db/client";
import { accounts, adminUsers, customers, sessions } from "@/server/db/schema";

import { connectAsOwner, expectPgError, SQLSTATE, type TestTx } from "./db";
import { resetData } from "./fixtures";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));
// The real env module, loaded while the removed off-switches are still set in
// the process environment: they must have no effect on the guards.
vi.mock("@/lib/env", async (importOriginal) => {
  const { loadRealEnvModule } = await import("../support/real-env");
  return loadRealEnvModule(importOriginal, {
    ADMIN_MFA_ENFORCED: "false",
    TWO_FACTOR_ALLOW_LEGACY_V1: "true",
  });
});
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) ?? "" } : undefined,
    getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
  }),
}));
// The real withDbActor, but on the test database and as mm_app, so the
// guards run against row-level security exactly as in production.
vi.mock("@/server/db/client", () => ({
  withDbActor: vi.fn(
    <T>(actor: DbActor, fn: (tx: TestTx) => Promise<T>): Promise<T> =>
      db.transaction(async (tx) => {
        await tx.execute(sql`set local role mm_app`);
        await tx.execute(actorSettingsQuery(actor));
        return fn(tx);
      }),
  ),
}));

const SESSION_COOKIE = "__Secure-next-auth.session-token";
const GUEST_COOKIE = "__Host-mm_guest";

const jar = new Map<string, string>();
const { db, close } = connectAsOwner();
afterAll(close);
beforeEach(async () => {
  jar.clear();
  await resetData(db);
});

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

async function newCustomer(email: string): Promise<string> {
  const [row] = await db
    .insert(customers)
    .values({ email })
    .returning({ id: customers.id });
  if (!row) throw new Error("customer insert returned no row");
  return row.id;
}

/** Creates a session for the customer and puts its token in the cookie jar. */
async function signIn(
  customerId: string,
  {
    createdAgo = "1 minute",
    expiresIn = "1 hour",
    twoFactor = false,
  }: { createdAgo?: string; expiresIn?: string; twoFactor?: boolean } = {},
): Promise<void> {
  const token = generateToken();
  await db.insert(sessions).values({
    sessionTokenHash: hashToken(token),
    userId: customerId,
    createdAt: sql`now() - ${createdAgo}::interval`,
    expires: sql`now() + ${expiresIn}::interval`,
    twoFactorVerifiedAt: twoFactor ? sql`now()` : null,
  });
  jar.set(SESSION_COOKIE, token);
}

async function grantRole(
  email: string,
  role: "admin" | "staff",
  {
    updatedAgo = "1 hour",
    disabled = false,
    customerId = null,
    twoFactorEnabled = true,
  }: {
    updatedAgo?: string;
    disabled?: boolean;
    customerId?: string | null;
    twoFactorEnabled?: boolean;
  } = {},
): Promise<string> {
  const [row] = await db
    .insert(adminUsers)
    .values({
      email,
      role,
      customerId,
      disabledAt: disabled ? sql`now()` : null,
      twoFactorEnabledAt: twoFactorEnabled
        ? sql`now() - ${updatedAgo}::interval`
        : null,
      createdAt: sql`now() - ${updatedAgo}::interval`,
      updatedAt: sql`now() - ${updatedAgo}::interval`,
    })
    .returning({ id: adminUsers.id });
  if (!row) throw new Error("admin insert returned no row");
  return row.id;
}

async function expectUnauthenticated(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(UnauthenticatedError);
  expect(error).toMatchObject({ status: 401 });
}

async function expectForbidden(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ForbiddenError);
  expect(error).toMatchObject({ status: 403 });
}

describe("requireCustomer", () => {
  test("returns the customer and a customer actor for a valid session", async () => {
    const customerId = await newCustomer("shopper@example.test");
    await signIn(customerId);
    await expect(requireCustomer()).resolves.toEqual({
      customerId,
      actor: { kind: "customer", customerId },
    });
    expect(withDbActor).toHaveBeenCalledExactlyOnceWith(
      { kind: "system" },
      expect.any(Function),
    );
  });

  test("adds the hashed guest cookie to the actor when one is present", async () => {
    const customerId = await newCustomer("shopper@example.test");
    await signIn(customerId);
    const guestToken = generateToken();
    jar.set(GUEST_COOKIE, guestToken);
    await expect(requireCustomer()).resolves.toEqual({
      customerId,
      actor: {
        kind: "customer",
        customerId,
        guestSessionHash: sha256(guestToken),
      },
    });
  });

  test("refuses a request without a session cookie, without a query", async () => {
    await expectUnauthenticated(requireCustomer());
    expect(withDbActor).not.toHaveBeenCalled();
  });

  test("refuses a malformed session cookie without a query", async () => {
    jar.set(SESSION_COOKIE, "not-a-session-token");
    await expectUnauthenticated(requireCustomer());
    expect(withDbActor).not.toHaveBeenCalled();
  });

  test("refuses an unknown session token", async () => {
    jar.set(SESSION_COOKIE, generateToken());
    await expectUnauthenticated(requireCustomer());
  });

  test("refuses the non-secure cookie name on an https site", async () => {
    const customerId = await newCustomer("shopper@example.test");
    await signIn(customerId);
    const token = jar.get(SESSION_COOKIE) ?? "";
    jar.clear();
    jar.set("next-auth.session-token", token);
    await expectUnauthenticated(requireCustomer());
  });

  test("refuses an expired session, judged by database time", async () => {
    const customerId = await newCustomer("shopper@example.test");
    await signIn(customerId, { expiresIn: "-1 second" });
    await expectUnauthenticated(requireCustomer());
  });

  test("refuses the session of a deleted customer", async () => {
    const customerId = await newCustomer("shopper@example.test");
    await signIn(customerId);
    await db
      .update(customers)
      .set({ deletedAt: sql`now()` })
      .where(sql`${customers.id} = ${customerId}`);
    await expectUnauthenticated(requireCustomer());
  });
});

describe("requireStaffOrAdmin", () => {
  test("returns the staff role, admin user id and staff actor when MFA verified", async () => {
    const customerId = await newCustomer("staff@example.test");
    const adminUserId = await grantRole("Staff@Example.test", "staff");
    await signIn(customerId, { createdAgo: "10 minutes", twoFactor: true });
    await expect(requireStaffOrAdmin()).resolves.toEqual({
      role: "staff",
      adminUserId,
      customerId,
      actor: { kind: "staff", adminUserId },
      twoFactorVerified: true,
    });
  });

  test("returns the admin role and admin actor when MFA verified", async () => {
    const customerId = await newCustomer("admin@example.test");
    const adminUserId = await grantRole("admin@example.test", "admin", {
      customerId,
    });
    await signIn(customerId, { twoFactor: true });
    await expect(requireStaffOrAdmin()).resolves.toMatchObject({
      role: "admin",
      adminUserId,
      actor: { kind: "admin", adminUserId },
      twoFactorVerified: true,
    });
  });

  test("refuses unverified and unenrolled staff/admin sessions when MFA enforced (default)", async () => {
    const customerId = await newCustomer("staff@example.test");
    await grantRole("staff@example.test", "staff", { twoFactorEnabled: false });
    await signIn(customerId, { twoFactor: false });
    await expect(requireStaffOrAdmin()).rejects.toBeInstanceOf(
      MfaRequiredError,
    );
    await expect(requirePrivilegedIdentity()).resolves.toMatchObject({
      role: "staff",
      mfaEnrolled: false,
      twoFactorVerified: false,
    });
  });

  test("a leftover ADMIN_MFA_ENFORCED=false in the environment cannot let an unverified session in", async () => {
    const customerId = await newCustomer("staff@example.test");
    await grantRole("staff@example.test", "staff");
    await signIn(customerId, { twoFactor: false });
    await expect(requireStaffOrAdmin()).rejects.toBeInstanceOf(
      MfaRequiredError,
    );
  });

  test("a linked Google account gives no role; only admin_users does", async () => {
    const customerId = await newCustomer("shopper@example.test");
    await db.insert(accounts).values({
      userId: customerId,
      type: "oauth",
      provider: "google",
      providerAccountId: "google-subject-1",
    });
    await signIn(customerId);
    await expectForbidden(requireStaffOrAdmin());
  });

  test("a role granted after sign-in needs a new sign-in", async () => {
    const customerId = await newCustomer("staff@example.test");
    await signIn(customerId, { createdAgo: "2 hours" });
    await grantRole("staff@example.test", "staff", { updatedAgo: "1 hour" });
    await expectUnauthenticated(requireStaffOrAdmin());
    // The same person can still shop with that session.
    await expect(requireCustomer()).resolves.toMatchObject({ customerId });

    await signIn(customerId, { twoFactor: true });
    await expect(requireStaffOrAdmin()).resolves.toMatchObject({
      role: "staff",
    });
  });

  test("refuses a staff session more than 12 hours old, even if not expired", async () => {
    const customerId = await newCustomer("staff@example.test");
    await grantRole("staff@example.test", "staff", { updatedAgo: "2 days" });
    await signIn(customerId, { createdAgo: "12 hours 1 minute" });
    await expectUnauthenticated(requireStaffOrAdmin());
  });

  test("refuses an expired staff session", async () => {
    const customerId = await newCustomer("staff@example.test");
    await grantRole("staff@example.test", "staff");
    await signIn(customerId, { expiresIn: "-1 second" });
    await expectUnauthenticated(requireStaffOrAdmin());
  });

  test("refuses a disabled staff member", async () => {
    const customerId = await newCustomer("staff@example.test");
    await grantRole("staff@example.test", "staff", { disabled: true });
    await signIn(customerId);
    await expectForbidden(requireStaffOrAdmin());
  });

  test("refuses an admin row linked to a different customer", async () => {
    const otherId = await newCustomer("other@example.test");
    const customerId = await newCustomer("staff@example.test");
    await grantRole("staff@example.test", "staff", { customerId: otherId });
    await signIn(customerId);
    await expectForbidden(requireStaffOrAdmin());
  });

  test("refuses a request without a session", async () => {
    await expectUnauthenticated(requireStaffOrAdmin());
  });
});

describe("requireAdmin", () => {
  test("allows an admin with verified MFA", async () => {
    const customerId = await newCustomer("admin@example.test");
    const adminUserId = await grantRole("admin@example.test", "admin");
    await signIn(customerId, { twoFactor: true });
    await expect(requireAdmin()).resolves.toMatchObject({
      role: "admin",
      adminUserId,
      actor: { kind: "admin", adminUserId },
      twoFactorVerified: true,
    });
  });

  test("refuses staff", async () => {
    const customerId = await newCustomer("staff@example.test");
    await grantRole("staff@example.test", "staff");
    await signIn(customerId, { twoFactor: true });
    await expectForbidden(requireAdmin());
  });

  test("refuses a customer", async () => {
    const customerId = await newCustomer("shopper@example.test");
    await signIn(customerId);
    await expectForbidden(requireAdmin());
  });
});

describe("role changes clear MFA verification", () => {
  async function sessionVerifiedAt(customerId: string): Promise<unknown> {
    const [row] = await db
      .select({ verifiedAt: sessions.twoFactorVerifiedAt })
      .from(sessions)
      .where(sql`${sessions.userId} = ${customerId}::uuid`);
    return row?.verifiedAt ?? null;
  }

  test("promoting a verified staff member to admin by owner SQL (no updated_at bump) needs MFA again", async () => {
    const customerId = await newCustomer("staff@example.test");
    const adminUserId = await grantRole("staff@example.test", "staff");
    await signIn(customerId, { twoFactor: true });
    await expect(requireStaffOrAdmin()).resolves.toMatchObject({
      role: "staff",
      twoFactorVerified: true,
    });

    await db.execute(
      sql`update public.admin_users set role = 'admin' where id = ${adminUserId}::uuid`,
    );

    expect(await sessionVerifiedAt(customerId)).toBeNull();
    await expect(requireAdmin()).rejects.toBeInstanceOf(MfaRequiredError);
    // The session itself survives: the person re-verifies at /admin/mfa.
    await expect(requirePrivilegedIdentity()).resolves.toMatchObject({
      role: "admin",
      twoFactorVerified: false,
    });
  });

  test("a role change made through mm_app by an admin also clears the target's verification", async () => {
    const actorId = await grantRole("boss@example.test", "admin");
    const customerId = await newCustomer("admin@example.test");
    const targetId = await grantRole("admin@example.test", "admin");
    await signIn(customerId, { twoFactor: true });

    await db.transaction(async (tx) => {
      await tx.execute(sql`set local role mm_app`);
      await tx.execute(
        actorSettingsQuery({ kind: "admin", adminUserId: actorId }),
      );
      await tx.execute(
        sql`update public.admin_users set role = 'staff' where id = ${targetId}::uuid`,
      );
    });

    expect(await sessionVerifiedAt(customerId)).toBeNull();
    await expect(requireStaffOrAdmin()).rejects.toBeInstanceOf(
      MfaRequiredError,
    );
  });

  test("an update that leaves the role unchanged keeps verification", async () => {
    const customerId = await newCustomer("staff@example.test");
    const adminUserId = await grantRole("staff@example.test", "staff");
    await signIn(customerId, { twoFactor: true });

    await db.execute(
      sql`update public.admin_users set role = 'staff' where id = ${adminUserId}::uuid`,
    );

    expect(await sessionVerifiedAt(customerId)).not.toBeNull();
    await expect(requireStaffOrAdmin()).resolves.toMatchObject({
      twoFactorVerified: true,
    });
  });

  test("only the changed person's sessions lose verification", async () => {
    const changedCustomer = await newCustomer("staff@example.test");
    const changedId = await grantRole("staff@example.test", "staff");
    const otherCustomer = await newCustomer("other@example.test");
    await grantRole("other@example.test", "staff");
    await signIn(otherCustomer, { twoFactor: true });
    await signIn(changedCustomer, { twoFactor: true });

    await db.execute(
      sql`update public.admin_users set role = 'admin' where id = ${changedId}::uuid`,
    );

    expect(await sessionVerifiedAt(changedCustomer)).toBeNull();
    expect(await sessionVerifiedAt(otherCustomer)).not.toBeNull();
  });
});

describe("access changes clear MFA verification on every session", () => {
  type Connection = "owner" | "mm_app";

  async function verifiedSessionCount(customerId: string): Promise<number> {
    const [row] = (await db.execute(sql`
      select count(*)::int as count from public.sessions
      where user_id = ${customerId}::uuid and two_factor_verified_at is not null
    `)) as unknown as { count: number }[];
    return row?.count ?? 0;
  }

  /** Runs one admin_users statement over the chosen connection, committed. */
  async function runAs(
    connection: Connection,
    statement: ReturnType<typeof sql>,
  ): Promise<void> {
    if (connection === "owner") {
      await db.execute(statement);
      return;
    }
    const actorId = await grantRole("boss@example.test", "admin");
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local role mm_app`);
      await tx.execute(
        actorSettingsQuery({ kind: "admin", adminUserId: actorId }),
      );
      await tx.execute(statement);
    });
  }

  /** An admin row linked by email only, with two verified sessions. */
  async function verifiedAdmin(options: { disabled?: boolean } = {}) {
    const customerId = await newCustomer("Target@Example.test");
    const adminUserId = await grantRole("target@example.test", "staff", {
      disabled: options.disabled ?? false,
    });
    await signIn(customerId, { twoFactor: true });
    await signIn(customerId, { twoFactor: true });
    const [row] = (await db.execute(sql`
      select updated_at::text as "updatedAt" from public.admin_users
      where id = ${adminUserId}::uuid
    `)) as unknown as { updatedAt: string }[];
    expect(await verifiedSessionCount(customerId)).toBe(2);
    return { customerId, adminUserId, updatedAt: row?.updatedAt };
  }

  async function updatedAtOf(adminUserId: string): Promise<string | undefined> {
    const [row] = (await db.execute(sql`
      select updated_at::text as "updatedAt" from public.admin_users
      where id = ${adminUserId}::uuid
    `)) as unknown as { updatedAt: string }[];
    return row?.updatedAt;
  }

  const connections: Connection[] = ["owner", "mm_app"];

  test.each(connections)(
    "disabling an admin over %s clears every session without touching updated_at",
    async (connection) => {
      const target = await verifiedAdmin();
      await runAs(
        connection,
        sql`update public.admin_users set disabled_at = now() where id = ${target.adminUserId}::uuid`,
      );
      expect(await updatedAtOf(target.adminUserId)).toBe(target.updatedAt);
      expect(await verifiedSessionCount(target.customerId)).toBe(0);
    },
  );

  test.each(connections)(
    "re-enabling a disabled admin over %s clears every session without touching updated_at",
    async (connection) => {
      const target = await verifiedAdmin({ disabled: true });
      await runAs(
        connection,
        sql`update public.admin_users set disabled_at = null where id = ${target.adminUserId}::uuid`,
      );
      expect(await updatedAtOf(target.adminUserId)).toBe(target.updatedAt);
      expect(await verifiedSessionCount(target.customerId)).toBe(0);
    },
  );

  test.each(connections)(
    "changing the role over %s clears every session without touching updated_at",
    async (connection) => {
      const target = await verifiedAdmin();
      await runAs(
        connection,
        sql`update public.admin_users set role = 'admin' where id = ${target.adminUserId}::uuid`,
      );
      expect(await updatedAtOf(target.adminUserId)).toBe(target.updatedAt);
      expect(await verifiedSessionCount(target.customerId)).toBe(0);
    },
  );

  test("deleting an admin row by owner SQL clears every session", async () => {
    const target = await verifiedAdmin();
    await runAs(
      "owner",
      sql`delete from public.admin_users where id = ${target.adminUserId}::uuid`,
    );
    expect(await verifiedSessionCount(target.customerId)).toBe(0);
  });

  test("mm_app cannot delete admin rows at all, so verification is untouched", async () => {
    const target = await verifiedAdmin();
    await expectPgError(
      runAs(
        "mm_app",
        sql`delete from public.admin_users where id = ${target.adminUserId}::uuid`,
      ),
      SQLSTATE.insufficientPrivilege,
    );
    expect(await verifiedSessionCount(target.customerId)).toBe(2);
  });

  test.each<[Connection, string]>([
    ["owner", "two_factor_last_step = 7"],
    ["owner", "email = email, role = role, disabled_at = disabled_at"],
    ["mm_app", "customer_id = customer_id"],
    ["mm_app", "email = email, role = role, disabled_at = disabled_at"],
  ])(
    "an unrelated update over %s (%s) keeps verification",
    async (connection, assignments) => {
      const target = await verifiedAdmin();
      await runAs(
        connection,
        sql.raw(
          `update public.admin_users set ${assignments} where id = '${target.adminUserId}'`,
        ),
      );
      expect(await verifiedSessionCount(target.customerId)).toBe(2);
    },
  );

  test("disabling one admin leaves other admins' sessions verified", async () => {
    const target = await verifiedAdmin();
    const otherCustomer = await newCustomer("other@example.test");
    await grantRole("other@example.test", "staff");
    await signIn(otherCustomer, { twoFactor: true });
    await runAs(
      "owner",
      sql`update public.admin_users set disabled_at = now() where id = ${target.adminUserId}::uuid`,
    );
    expect(await verifiedSessionCount(target.customerId)).toBe(0);
    expect(await verifiedSessionCount(otherCustomer)).toBe(1);
  });
});
