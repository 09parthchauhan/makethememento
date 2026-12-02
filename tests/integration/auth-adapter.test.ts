import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import { createAuthAdapter, type AuthAdapter } from "@/server/auth/adapter";
import {
  loadSessionContext,
  loadSignInFlags,
} from "@/server/auth/session-store";
import { generateToken, hashToken } from "@/server/auth/tokens";
import {
  accounts,
  adminUsers,
  customers,
  sessions,
  verificationTokens,
} from "@/server/db/schema";

import { asApp, connectAsOwner, type TestTx } from "./db";
import { resetData } from "./fixtures";

const { db, close } = connectAsOwner();
afterAll(close);
beforeEach(() => resetData(db));

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Runs `fn` as mm_app with the system actor, then rolls everything back. */
function asSystem<T>(
  fn: (adapter: AuthAdapter, tx: TestTx) => Promise<T>,
): Promise<T> {
  return asApp(db, { kind: "system" }, (tx) =>
    fn(
      createAuthAdapter((run) => run(tx)),
      tx,
    ),
  );
}

async function dbNow(tx: TestTx): Promise<Date> {
  const [row] = await tx
    .select({ now: sql`now()`.mapWith(sessions.createdAt) })
    .from(sql`(select 1) as one`);
  if (!row) throw new Error("now() returned no row");
  return row.now;
}

async function newCustomer(adapter: AuthAdapter, email: string) {
  return adapter.createUser({ email, emailVerified: null, name: null });
}

describe("auth adapter: users", () => {
  test("creates a customer with a lowercase email", async () => {
    await asSystem(async (adapter, tx) => {
      const user = await newCustomer(adapter, "New.Customer@Example.Test");
      expect(user.email).toBe("new.customer@example.test");
      const [row] = await tx
        .select({ email: customers.email })
        .from(customers)
        .where(eq(customers.id, user.id));
      expect(row?.email).toBe("new.customer@example.test");
    });
  });

  test("finds a customer by email regardless of case", async () => {
    await asSystem(async (adapter) => {
      const user = await newCustomer(adapter, "case@example.test");
      expect((await adapter.getUserByEmail("CASE@Example.TEST"))?.id).toBe(
        user.id,
      );
      expect(await adapter.getUserByEmail("missing@example.test")).toBeNull();
    });
  });

  test("finds a customer by id and returns null for unknown or malformed ids", async () => {
    await asSystem(async (adapter) => {
      const user = await newCustomer(adapter, "by-id@example.test");
      expect((await adapter.getUser(user.id))?.email).toBe(
        "by-id@example.test",
      );
      expect(
        await adapter.getUser("00000000-0000-4000-8000-000000000000"),
      ).toBeNull();
      expect(await adapter.getUser("not-a-uuid")).toBeNull();
    });
  });

  test("updates emailVerified but never the email address", async () => {
    await asSystem(async (adapter) => {
      const user = await newCustomer(adapter, "verify@example.test");
      const verifiedAt = new Date("2026-01-01T00:00:00.000Z");
      const updated = await adapter.updateUser({
        id: user.id,
        email: "attacker@example.test",
        emailVerified: verifiedAt,
      });
      expect(updated.email).toBe("verify@example.test");
      expect(updated.emailVerified?.toISOString()).toBe(
        verifiedAt.toISOString(),
      );
    });
  });
});

describe("auth adapter: accounts", () => {
  test("links an account without storing OAuth tokens", async () => {
    await asSystem(async (adapter, tx) => {
      const user = await newCustomer(adapter, "google@example.test");
      await adapter.linkAccount({
        userId: user.id,
        type: "oauth",
        provider: "google",
        providerAccountId: "google-subject-1",
        access_token: "synthetic-access-token",
        refresh_token: "synthetic-refresh-token",
        id_token: "synthetic-id-token",
        token_type: "bearer",
        scope: "openid email profile",
        expires_at: 1_900_000_000,
      });
      const [row] = await tx
        .select()
        .from(accounts)
        .where(eq(accounts.userId, user.id));
      expect(row).toMatchObject({
        type: "oauth",
        provider: "google",
        providerAccountId: "google-subject-1",
        accessToken: null,
        refreshToken: null,
        idToken: null,
        tokenType: null,
        scope: null,
        expiresAt: null,
        sessionState: null,
      });
    });
  });

  test("finds the customer by provider account and null for unknown accounts", async () => {
    await asSystem(async (adapter) => {
      const user = await newCustomer(adapter, "linked@example.test");
      await adapter.linkAccount({
        userId: user.id,
        type: "oauth",
        provider: "google",
        providerAccountId: "google-subject-2",
      });
      expect(
        (
          await adapter.getUserByAccount({
            provider: "google",
            providerAccountId: "google-subject-2",
          })
        )?.id,
      ).toBe(user.id);
      expect(
        await adapter.getUserByAccount({
          provider: "google",
          providerAccountId: "unknown-subject",
        }),
      ).toBeNull();
    });
  });
});

describe("auth adapter: sessions", () => {
  test("stores only the SHA-256 hash of the session token", async () => {
    await asSystem(async (adapter, tx) => {
      const user = await newCustomer(adapter, "hash@example.test");
      const token = generateToken();
      const created = await adapter.createSession({
        sessionToken: token,
        userId: user.id,
        expires: new Date(Date.now() + 30 * DAY_MS),
      });
      expect(created.sessionToken).toBe(token);
      const rows = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.userId, user.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.sessionTokenHash).toBe(hashToken(token));
      expect(JSON.stringify(rows)).not.toContain(token);
    });
  });

  test("returns the session and customer for the raw token only", async () => {
    await asSystem(async (adapter) => {
      const user = await newCustomer(adapter, "lookup@example.test");
      const token = generateToken();
      await adapter.createSession({
        sessionToken: token,
        userId: user.id,
        expires: new Date(Date.now() + DAY_MS),
      });
      const found = await adapter.getSessionAndUser(token);
      expect(found?.session.sessionToken).toBe(token);
      expect(found?.session.userId).toBe(user.id);
      expect(found?.user.email).toBe("lookup@example.test");
      expect(await adapter.getSessionAndUser(hashToken(token))).toBeNull();
      expect(await adapter.getSessionAndUser(generateToken())).toBeNull();
    });
  });

  test("keeps the requested 30-day lifetime for customer sessions", async () => {
    await asSystem(async (adapter) => {
      const user = await newCustomer(adapter, "long@example.test");
      const expires = new Date(Date.now() + 30 * DAY_MS);
      const created = await adapter.createSession({
        sessionToken: generateToken(),
        userId: user.id,
        expires,
      });
      expect(created.expires.getTime()).toBe(expires.getTime());
    });
  });

  test("extends and deletes a session by its raw token", async () => {
    await asSystem(async (adapter) => {
      const user = await newCustomer(adapter, "extend@example.test");
      const token = generateToken();
      await adapter.createSession({
        sessionToken: token,
        userId: user.id,
        expires: new Date(Date.now() + DAY_MS),
      });
      const later = new Date(Date.now() + 30 * DAY_MS);
      const updated = await adapter.updateSession({
        sessionToken: token,
        expires: later,
      });
      expect(updated?.sessionToken).toBe(token);
      expect(updated?.expires.getTime()).toBe(later.getTime());

      await adapter.deleteSession(token);
      expect(await adapter.getSessionAndUser(token)).toBeNull();
    });
  });

  test("caps staff and admin sessions at 12 hours after sign-in, also when extended", async () => {
    await db
      .insert(adminUsers)
      .values({ email: "Staff.Member@Example.Test", role: "staff" });
    await asSystem(async (adapter, tx) => {
      const user = await newCustomer(adapter, "staff.member@example.test");
      const token = generateToken();
      const now = await dbNow(tx);
      const created = await adapter.createSession({
        sessionToken: token,
        userId: user.id,
        expires: new Date(now.getTime() + 30 * DAY_MS),
      });
      expect(created.expires.getTime()).toBe(now.getTime() + 12 * HOUR_MS);

      const updated = await adapter.updateSession({
        sessionToken: token,
        expires: new Date(now.getTime() + 30 * DAY_MS),
      });
      expect(updated?.expires.getTime()).toBe(now.getTime() + 12 * HOUR_MS);
    });
  });

  test("does not cap sessions for disabled staff", async () => {
    await db.insert(adminUsers).values({
      email: "former@example.test",
      role: "staff",
      disabledAt: new Date(),
    });
    await asSystem(async (adapter) => {
      const user = await newCustomer(adapter, "former@example.test");
      const expires = new Date(Date.now() + 30 * DAY_MS);
      const created = await adapter.createSession({
        sessionToken: generateToken(),
        userId: user.id,
        expires,
      });
      expect(created.expires.getTime()).toBe(expires.getTime());
    });
  });

  test("returns no session once it has expired, so Auth.js cannot link to it", async () => {
    await asSystem(async (adapter) => {
      const user = await newCustomer(adapter, "expired@example.test");
      const token = generateToken();
      await adapter.createSession({
        sessionToken: token,
        userId: user.id,
        expires: new Date(Date.now() - 1000),
      });
      expect(await adapter.getSessionAndUser(token)).toBeNull();
    });
  });

  test("returns no session for a deleted customer", async () => {
    await asSystem(async (adapter, tx) => {
      const user = await newCustomer(adapter, "deleted@example.test");
      const token = generateToken();
      await adapter.createSession({
        sessionToken: token,
        userId: user.id,
        expires: new Date(Date.now() + DAY_MS),
      });
      await tx
        .update(customers)
        .set({ deletedAt: new Date() })
        .where(eq(customers.id, user.id));
      expect(await adapter.getSessionAndUser(token)).toBeNull();
    });
  });
});

describe("auth adapter: email-link tokens", () => {
  test("a verification token can be used only once", async () => {
    await asSystem(async (adapter, tx) => {
      const token = {
        identifier: "link@example.test",
        token: hashToken("synthetic-link-token"),
        expires: new Date(Date.now() + 15 * 60 * 1000),
      };
      await adapter.createVerificationToken(token);
      const used = await adapter.useVerificationToken({
        identifier: token.identifier,
        token: token.token,
      });
      expect(used?.identifier).toBe(token.identifier);
      expect(used?.expires.getTime()).toBe(token.expires.getTime());
      expect(
        await adapter.useVerificationToken({
          identifier: token.identifier,
          token: token.token,
        }),
      ).toBeNull();
      expect(await tx.select().from(verificationTokens)).toHaveLength(0);
    });
  });
});

describe("loadSessionContext", () => {
  async function sessionFor(adapter: AuthAdapter, email: string) {
    const user = await newCustomer(adapter, email);
    const token = generateToken();
    await adapter.createSession({
      sessionToken: token,
      userId: user.id,
      expires: new Date(Date.now() + DAY_MS),
    });
    return { user, tokenHash: hashToken(token) };
  }

  test("returns the customer, session times and database time for a customer", async () => {
    await asSystem(async (adapter, tx) => {
      const { user, tokenHash } = await sessionFor(
        adapter,
        "context@example.test",
      );
      const context = await loadSessionContext(tx, tokenHash);
      expect(context).toMatchObject({
        customer: { id: user.id, email: "context@example.test" },
        admin: null,
      });
      expect(context?.session.createdAt).toBeInstanceOf(Date);
      expect(context?.session.expires).toBeInstanceOf(Date);
      expect(context?.session.twoFactorVerifiedAt).toBeNull();
      expect(context?.now.getTime()).toBe((await dbNow(tx)).getTime());
    });
  });

  test("resolves the admin role from admin_users by email, ignoring case", async () => {
    const [admin] = await db
      .insert(adminUsers)
      .values({ email: "Owner@Example.Test", role: "admin" })
      .returning();
    await asSystem(async (adapter, tx) => {
      const { tokenHash } = await sessionFor(adapter, "owner@example.test");
      const context = await loadSessionContext(tx, tokenHash);
      expect(context?.admin).toMatchObject({ id: admin?.id, role: "admin" });
      expect(context?.admin?.updatedAt).toBeInstanceOf(Date);
    });
  });

  test("ignores disabled admin users", async () => {
    await db.insert(adminUsers).values({
      email: "disabled@example.test",
      role: "admin",
      disabledAt: new Date(),
    });
    await asSystem(async (adapter, tx) => {
      const { tokenHash } = await sessionFor(adapter, "disabled@example.test");
      expect((await loadSessionContext(tx, tokenHash))?.admin).toBeNull();
    });
  });

  test("ignores an admin user linked to a different customer", async () => {
    const [other] = await db
      .insert(customers)
      .values({ email: "other@example.test" })
      .returning();
    await db.insert(adminUsers).values({
      email: "mismatch@example.test",
      role: "admin",
      customerId: other?.id,
    });
    await asSystem(async (adapter, tx) => {
      const { tokenHash } = await sessionFor(adapter, "mismatch@example.test");
      expect((await loadSessionContext(tx, tokenHash))?.admin).toBeNull();
    });
  });

  test("returns null for an unknown token hash", async () => {
    await asSystem(async (_adapter, tx) => {
      expect(await loadSessionContext(tx, hashToken("unknown"))).toBeNull();
    });
  });
});

describe("loadSignInFlags", () => {
  test("flags admin_users emails, enabled or disabled, ignoring case", async () => {
    await db.insert(adminUsers).values([
      { email: "Boss@Example.Test", role: "admin" },
      { email: "gone@example.test", role: "staff", disabledAt: new Date() },
    ]);
    await asSystem(async (_adapter, tx) => {
      expect(await loadSignInFlags(tx, "boss@example.test")).toEqual({
        adminEmail: true,
        deletedCustomer: false,
      });
      expect(await loadSignInFlags(tx, "GONE@example.test")).toEqual({
        adminEmail: true,
        deletedCustomer: false,
      });
      expect(await loadSignInFlags(tx, "nobody@example.test")).toEqual({
        adminEmail: false,
        deletedCustomer: false,
      });
    });
  });

  test("flags deleted customers only", async () => {
    await db
      .insert(customers)
      .values([
        { email: "erased@example.test", deletedAt: new Date() },
        { email: "active@example.test" },
      ]);
    await asSystem(async (_adapter, tx) => {
      expect(await loadSignInFlags(tx, "Erased@example.test")).toEqual({
        adminEmail: false,
        deletedCustomer: true,
      });
      expect(await loadSignInFlags(tx, "active@example.test")).toEqual({
        adminEmail: false,
        deletedCustomer: false,
      });
    });
  });
});
