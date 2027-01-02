import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

// Next.js enforces this marker at bundle time; Vitest runs outside that bundler.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", async (importOriginal) => {
  const { loadRealEnvModule } = await import("../support/real-env");
  return loadRealEnvModule(importOriginal);
});
vi.mock("@/server/db/client", () => ({
  withDbActor: () => {
    throw new Error("the rotation test passes explicit dependencies");
  },
}));

import type { PrivilegedIdentityAuth } from "@/server/auth/guards";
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
  generateTotpCode,
  MfaCryptoError,
  type MfaKeyring,
  mfaKeyId,
} from "@/server/auth/totp";
import { generateToken, hashToken } from "@/server/auth/tokens";
import { actorSettingsQuery, type DbActor } from "@/server/db/actor";
import type { DbTransaction } from "@/server/db/client";
import { insertAdminAuditEntry } from "@/server/db/insert";
import { adminUsers, customers, sessions } from "@/server/db/schema";
import {
  AdminMfaError,
  type AdminMfaDeps,
  confirmAdminMfaEnrollment,
  startAdminMfaEnrollment,
  verifyAdminMfa,
} from "@/server/services/admin-mfa";

import { connectAsOwner } from "./db";
import { resetData } from "./fixtures";

// Synthetic keys, never real secrets.
const KEY_A = Buffer.alloc(32, 0x0a).toString("base64");
const KEY_B = Buffer.alloc(32, 0x0b).toString("base64");
const KEY_C = Buffer.alloc(32, 0x0c).toString("base64");

const { db, close } = connectAsOwner();
afterAll(close);
beforeEach(async () => {
  await resetData(db);
});

/** Committed mm_app transaction, as the app runs in production. */
function asApp<T>(
  actor: DbActor,
  fn: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role mm_app`);
    await tx.execute(actorSettingsQuery(actor));
    return fn(tx as unknown as DbTransaction);
  });
}

/** One "process start": the real service with a fixed keyring and clock. */
function deploy(keyring: MfaKeyring, nowMs: () => number): AdminMfaDeps {
  return {
    keyring,
    nowMs,
    checkRateLimit: async () => "allowed",
    runAsSystem: (fn) => asApp({ kind: "system" }, fn),
    recordAudit: (auth, action, changes) =>
      asApp(auth.actor, (tx) =>
        insertAdminAuditEntry(tx, {
          adminUserId: auth.adminUserId,
          actorRole: auth.role,
          action,
          entityType: "admin_user",
          entityId: auth.adminUserId,
          changes,
        }),
      ),
    store: {
      getCredentials: getMfaCredentials,
      setPendingSecret: setPendingMfaSecret,
      confirmEnrollment: confirmMfaEnrollmentDb,
      recordTotpVerification: recordTotpVerificationDb,
      consumeRecoveryCode: consumeRecoveryCodeDb,
      reencryptSecret: reencryptMfaSecret,
      selfResetAccount: selfResetMfaAccountDb,
    },
  };
}

async function createAdmin(email: string) {
  const [customer] = await db
    .insert(customers)
    .values({ email })
    .returning({ id: customers.id });
  if (!customer) throw new Error("customer missing");
  const [admin] = await db
    .insert(adminUsers)
    .values({
      email,
      role: "admin",
      customerId: customer.id,
      createdAt: sql`now() - interval '2 hours'`,
      updatedAt: sql`now() - interval '2 hours'`,
    })
    .returning({ id: adminUsers.id });
  if (!admin) throw new Error("admin missing");
  return { customerId: customer.id, adminUserId: admin.id, email };
}

/** A fresh, unverified sign-in for the admin. */
async function signIn(admin: Awaited<ReturnType<typeof createAdmin>>) {
  const sessionTokenHash = hashToken(generateToken());
  await db.insert(sessions).values({
    sessionTokenHash,
    userId: admin.customerId,
    createdAt: sql`now() - interval '1 minute'`,
    expires: sql`now() + interval '1 hour'`,
  });
  const auth: PrivilegedIdentityAuth = {
    role: "admin",
    adminUserId: admin.adminUserId,
    customerId: admin.customerId,
    email: admin.email,
    sessionTokenHash,
    actor: { kind: "admin", adminUserId: admin.adminUserId },
    mfaEnrolled: true,
    twoFactorVerified: false,
  };
  return auth;
}

async function storedState(adminUserId: string, sessionTokenHash: string) {
  const [row] = (await db.execute(sql`
    select a.two_factor_secret_encrypted as envelope,
      (select s.two_factor_verified_at is not null from public.sessions s
        where s.session_token_hash = ${sessionTokenHash}) as "sessionVerified",
      coalesce((select array_agg(l.action order by l.action)
        from public.admin_audit_log l where l.entity_id = a.id), '{}') as actions
    from public.admin_users a where a.id = ${adminUserId}::uuid
  `)) as unknown as {
    envelope: string;
    sessionVerified: boolean;
    actions: string[];
  }[];
  if (!row) throw new Error("admin row missing");
  return { ...row, keyId: row.envelope.split(":")[1] };
}

/** Enrols with KEY_A current and returns the plaintext TOTP secret. */
async function enrolUnderKeyA(
  admin: Awaited<ReturnType<typeof createAdmin>>,
  nowMs: number,
): Promise<string> {
  const deps = deploy({ current: KEY_A }, () => nowMs);
  const auth = await signIn(admin);
  const { secret } = await startAdminMfaEnrollment(auth, null, deps);
  await confirmAdminMfaEnrollment(
    auth,
    generateTotpCode(secret, nowMs),
    null,
    deps,
  );
  const state = await storedState(admin.adminUserId, auth.sessionTokenHash);
  expect(state.keyId).toBe(mfaKeyId(KEY_A));
  return secret;
}

const STEP_MS = 30_000;

describe("MFA encryption key rotation, end to end", () => {
  test("A -> (B, previous A) re-encrypts on verify -> B alone still verifies", async () => {
    const t0 = Date.now();
    const admin = await createAdmin("rotate@example.test");
    const secret = await enrolUnderKeyA(admin, t0);

    // Restart with B current and A previous: verify succeeds and re-encrypts.
    const rotating = deploy(
      { current: KEY_B, previous: KEY_A },
      () => t0 + 2 * STEP_MS,
    );
    const second = await signIn(admin);
    await expect(
      verifyAdminMfa(
        second,
        { code: generateTotpCode(secret, t0 + 2 * STEP_MS) },
        null,
        rotating,
      ),
    ).resolves.toEqual({ verified: true, method: "totp" });
    const rotated = await storedState(
      admin.adminUserId,
      second.sessionTokenHash,
    );
    expect(rotated.keyId).toBe(mfaKeyId(KEY_B));
    expect(rotated.sessionVerified).toBe(true);
    // Sorted: rows written in one transaction share created_at.
    expect(rotated.actions).toEqual([
      "mfa.enroll_confirmed",
      "mfa.enroll_started",
      "mfa.secret_reencrypted",
      "mfa.verify_succeeded",
    ]);

    // Restart again with A removed: verification still works, nothing rotates.
    const rotatedOnly = deploy({ current: KEY_B }, () => t0 + 4 * STEP_MS);
    const third = await signIn(admin);
    await expect(
      verifyAdminMfa(
        third,
        { code: generateTotpCode(secret, t0 + 4 * STEP_MS) },
        null,
        rotatedOnly,
      ),
    ).resolves.toEqual({ verified: true, method: "totp" });
    const settled = await storedState(
      admin.adminUserId,
      third.sessionTokenHash,
    );
    expect(settled.envelope).toBe(rotated.envelope);
    expect(settled.sessionVerified).toBe(true);
    expect(
      settled.actions.filter((a) => a === "mfa.secret_reencrypted"),
    ).toHaveLength(1);
  });

  test("a wrong previous key fails closed: no verification, no re-encryption", async () => {
    const t0 = Date.now();
    const admin = await createAdmin("wrong-previous@example.test");
    const secret = await enrolUnderKeyA(admin, t0);
    const auth = await signIn(admin);
    const beforeState = await storedState(
      admin.adminUserId,
      auth.sessionTokenHash,
    );

    const misconfigured = deploy(
      { current: KEY_B, previous: KEY_C },
      () => t0 + 2 * STEP_MS,
    );
    await expect(
      verifyAdminMfa(
        auth,
        { code: generateTotpCode(secret, t0 + 2 * STEP_MS) },
        null,
        misconfigured,
      ),
    ).rejects.toBeInstanceOf(MfaCryptoError);

    const afterState = await storedState(
      admin.adminUserId,
      auth.sessionTokenHash,
    );
    expect(afterState).toEqual(beforeState);
    expect(afterState.sessionVerified).toBe(false);
    expect(afterState.keyId).toBe(mfaKeyId(KEY_A));
  });

  test("failed verifies never re-encrypt: wrong code and replayed code", async () => {
    const t0 = Date.now();
    const admin = await createAdmin("failed-verify@example.test");
    const secret = await enrolUnderKeyA(admin, t0);
    const auth = await signIn(admin);
    const beforeState = await storedState(
      admin.adminUserId,
      auth.sessionTokenHash,
    );

    const rotating = deploy(
      { current: KEY_B, previous: KEY_A },
      () => t0 + 2 * STEP_MS,
    );
    const valid = generateTotpCode(secret, t0 + 2 * STEP_MS);
    const wrong = valid === "000000" ? "000001" : "000000";
    await expect(
      verifyAdminMfa(auth, { code: wrong }, null, rotating),
    ).rejects.toMatchObject({ code: "mfa_invalid_code" });

    // The enrolment code's step was already consumed: a replay is refused.
    const replaying = deploy({ current: KEY_B, previous: KEY_A }, () => t0);
    await expect(
      verifyAdminMfa(
        auth,
        { code: generateTotpCode(secret, t0) },
        null,
        replaying,
      ),
    ).rejects.toBeInstanceOf(AdminMfaError);

    const afterState = await storedState(
      admin.adminUserId,
      auth.sessionTokenHash,
    );
    expect(afterState.envelope).toBe(beforeState.envelope);
    expect(afterState.keyId).toBe(mfaKeyId(KEY_A));
    expect(afterState.sessionVerified).toBe(false);
    expect(afterState.actions).toEqual(
      [...beforeState.actions, "mfa.verify_failed", "mfa.verify_failed"].sort(),
    );
    expect(afterState.actions).not.toContain("mfa.secret_reencrypted");
  });
});
