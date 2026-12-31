import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: {
    UPSTASH_REDIS_REST_URL: "https://redis.invalid",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
    AUTH_SECRET: "test-auth-secret-value-at-least-32-chars",
    TWO_FACTOR_ENCRYPTION_KEY: "WlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlo=",
    TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS: undefined,
  },
}));

import { ForbiddenError } from "@/server/auth/errors";
import type { PrivilegedIdentityAuth } from "@/server/auth/guards";
import {
  decryptMfaSecret,
  encryptMfaSecret,
  generateTotpCode,
  hashRecoveryCode,
  mfaKeyId,
} from "@/server/auth/totp";
import type { DbTransaction } from "@/server/db/client";
import {
  AdminMfaError,
  confirmAdminMfaEnrollment,
  resetOwnAdminMfa,
  startAdminMfaEnrollment,
  verifyAdminMfa,
  type AdminMfaDeps,
} from "./admin-mfa";

const TEST_KEY = Buffer.alloc(32, 0x33).toString("base64");
const PREVIOUS_KEY = Buffer.alloc(32, 0x77).toString("base64");
const ADMIN_ID = "00000000-0000-4000-8000-000000000010";
const SESSION_HASH = "a".repeat(64);

function makeAuth(
  overrides?: Partial<PrivilegedIdentityAuth>,
): PrivilegedIdentityAuth {
  return {
    role: "admin",
    adminUserId: ADMIN_ID,
    customerId: "00000000-0000-4000-8000-000000000020",
    email: "admin@example.test",
    sessionTokenHash: SESSION_HASH,
    actor: { kind: "admin", adminUserId: ADMIN_ID },
    mfaEnrolled: false,
    twoFactorVerified: false,
    ...overrides,
  };
}

function createHarness(initialNowMs = 1_700_000_000_000) {
  let nowMs = initialNowMs;
  let rateLimitResult: "allowed" | "limited" | "unavailable" = "allowed";
  let failAtomicAudit = false;
  let failConfirmTx = false;
  const auditEvents: { action: string; changes: Record<string, unknown> }[] =
    [];
  let sessionsCleared = 0;
  const credentialReads: { adminUserId: string; sessionTokenHash: string }[] =
    [];

  const state = {
    twoFactorEnabledAt: null as Date | null,
    twoFactorSecretEncrypted: null as string | null,
    twoFactorPendingSecretEncrypted: null as string | null,
    twoFactorPendingExpiresAt: null as Date | null,
    twoFactorLastStep: null as number | null,
    updatedAt: new Date(initialNowMs - 86_400_000),
    recoveryHashes: new Map<string, Date | null>(),
    sessionVerifiedAt: null as Date | null,
  };

  const deps: AdminMfaDeps = {
    keyring: { current: TEST_KEY },
    nowMs: () => nowMs,
    checkRateLimit: async () => rateLimitResult,
    runAsSystem: async (fn) => fn({} as DbTransaction),
    recordAudit: async (_auth, action, changes) => {
      auditEvents.push({ action, changes });
    },
    store: {
      getCredentials: async (_tx, adminUserId, sessionTokenHash) => {
        credentialReads.push({ adminUserId, sessionTokenHash });
        return {
          twoFactorEnabledAt: state.twoFactorEnabledAt,
          twoFactorSecretEncrypted: state.twoFactorSecretEncrypted,
          twoFactorPendingSecretEncrypted:
            state.twoFactorPendingSecretEncrypted,
          twoFactorPendingExpiresAt: state.twoFactorPendingExpiresAt,
          twoFactorLastStep: state.twoFactorLastStep,
          updatedAt: state.updatedAt,
        };
      },
      reencryptSecret: async (_tx, input) => {
        if (
          state.twoFactorEnabledAt === null ||
          state.sessionVerifiedAt === null ||
          state.twoFactorSecretEncrypted !== input.expectedSecretEncrypted
        ) {
          return false;
        }
        state.twoFactorSecretEncrypted = input.replacementSecretEncrypted;
        auditEvents.push({ action: "mfa.secret_reencrypted", changes: {} });
        return true;
      },
      setPendingSecret: async (_tx, input) => {
        if (state.twoFactorEnabledAt !== null) return false;
        state.twoFactorPendingSecretEncrypted = input.secretEncrypted;
        state.twoFactorPendingExpiresAt = input.expiresAt;
        return true;
      },
      confirmEnrollment: async (_tx, input) => {
        if (failConfirmTx) {
          throw new Error("simulated confirm transaction error");
        }
        if (
          state.twoFactorEnabledAt !== null ||
          !state.twoFactorPendingSecretEncrypted ||
          !state.twoFactorPendingExpiresAt ||
          state.twoFactorPendingExpiresAt.getTime() <= nowMs
        ) {
          return false;
        }
        if (failAtomicAudit) {
          // Simulates PostgreSQL rolling back the whole SECURITY DEFINER tx.
          throw new Error("simulated atomic audit failure");
        }
        state.twoFactorSecretEncrypted = state.twoFactorPendingSecretEncrypted;
        state.twoFactorPendingSecretEncrypted = null;
        state.twoFactorPendingExpiresAt = null;
        state.twoFactorEnabledAt = new Date(nowMs);
        state.twoFactorLastStep = input.step;
        state.recoveryHashes.clear();
        for (const h of input.recoveryHashes) {
          state.recoveryHashes.set(h, null);
        }
        state.sessionVerifiedAt = new Date(nowMs);
        auditEvents.push({
          action: "mfa.enroll_confirmed",
          changes: { recoveryCodeCount: input.recoveryHashes.length },
        });
        return true;
      },
      recordTotpVerification: async (_tx, input) => {
        if (
          state.twoFactorEnabledAt === null ||
          (state.twoFactorLastStep !== null &&
            input.step <= state.twoFactorLastStep)
        ) {
          return false;
        }
        state.twoFactorLastStep = input.step;
        state.sessionVerifiedAt = new Date(nowMs);
        auditEvents.push({
          action: "mfa.verify_succeeded",
          changes: { method: "totp" },
        });
        return true;
      },
      consumeRecoveryCode: async (_tx, input) => {
        if (state.twoFactorEnabledAt === null) return false;
        if (!state.recoveryHashes.has(input.codeHash)) return false;
        if (state.recoveryHashes.get(input.codeHash) !== null) return false;
        state.recoveryHashes.set(input.codeHash, new Date(nowMs));
        state.sessionVerifiedAt = new Date(nowMs);
        auditEvents.push({ action: "mfa.recovery_used", changes: {} });
        return true;
      },
      selfResetAccount: async (_tx, input) => {
        if (state.twoFactorEnabledAt === null) return false;
        if (input.method === "totp") {
          if (
            state.twoFactorLastStep !== null &&
            input.step <= state.twoFactorLastStep
          ) {
            return false;
          }
        } else {
          if (
            !state.recoveryHashes.has(input.codeHash) ||
            state.recoveryHashes.get(input.codeHash) !== null
          ) {
            return false;
          }
        }
        state.twoFactorEnabledAt = null;
        state.twoFactorSecretEncrypted = null;
        state.twoFactorPendingSecretEncrypted = null;
        state.twoFactorPendingExpiresAt = null;
        state.twoFactorLastStep = null;
        state.recoveryHashes.clear();
        state.sessionVerifiedAt = null;
        sessionsCleared += 1;
        auditEvents.push({
          action: "mfa.reset",
          changes: { method: input.method },
        });
        return true;
      },
    },
  };

  return {
    deps,
    state,
    auditEvents,
    advanceMs: (delta: number) => {
      nowMs += delta;
    },
    setRateLimit: (value: "allowed" | "limited" | "unavailable") => {
      rateLimitResult = value;
    },
    setFailAtomicAudit: (value: boolean) => {
      failAtomicAudit = value;
    },
    setFailConfirmTx: (value: boolean) => {
      failConfirmTx = value;
    },
    sessionsCleared: () => sessionsCleared,
    credentialReads,
  };
}

describe("admin MFA service lifecycle", () => {
  test("enrolls with v3 key-id AAD secret, confirms atomically with audit, and logs no secrets", async () => {
    const h = createHarness();
    const auth = makeAuth();

    const setup = await startAdminMfaEnrollment(auth, "203.0.113.1", h.deps);
    expect(setup.otpauthUri).toContain(setup.secret);
    expect(h.state.twoFactorPendingSecretEncrypted).toMatch(
      new RegExp(`^v3:${mfaKeyId(TEST_KEY)}:`),
    );
    expect(h.state.twoFactorEnabledAt).toBeNull();

    const validCode = generateTotpCode(setup.secret, 1_700_000_000_000);
    const confirmed = await confirmAdminMfaEnrollment(
      auth,
      validCode,
      "203.0.113.1",
      h.deps,
    );
    expect(confirmed.verified).toBe(true);
    expect(confirmed.recoveryCodes).toHaveLength(10);
    expect(h.state.twoFactorEnabledAt).not.toBeNull();
    expect(h.state.recoveryHashes.size).toBe(10);

    // Retry after successful confirmation fails closed without returning codes again.
    await expect(
      confirmAdminMfaEnrollment(auth, validCode, "203.0.113.1", h.deps),
    ).rejects.toMatchObject({ code: "mfa_already_enabled" });
    await expect(
      startAdminMfaEnrollment(auth, "203.0.113.1", h.deps),
    ).rejects.toMatchObject({ code: "mfa_already_enabled" });

    // Audit log must never contain secrets, OTPs, recovery codes, or otpauth URIs.
    const serialized = JSON.stringify(h.auditEvents);
    expect(serialized).not.toContain(setup.secret);
    expect(serialized).not.toContain(validCode);
    expect(serialized).not.toContain("otpauth://");
    for (const rc of confirmed.recoveryCodes) {
      expect(serialized).not.toContain(rc);
    }
    expect(h.auditEvents.map((e) => e.action)).toEqual([
      "mfa.enroll_started",
      "mfa.enroll_confirmed",
    ]);
  });

  test("MFA-001: atomic audit or confirm failure rolls back so retry succeeds without lockout", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const auth = makeAuth();
    const setup = await startAdminMfaEnrollment(auth, null, h.deps);
    const code = generateTotpCode(setup.secret, start);

    // Simulate atomic audit failure inside confirmEnrollment.
    h.setFailAtomicAudit(true);
    await expect(
      confirmAdminMfaEnrollment(auth, code, null, h.deps),
    ).rejects.toThrow("simulated atomic audit failure");
    expect(h.state.twoFactorEnabledAt).toBeNull();
    expect(h.state.recoveryHashes.size).toBe(0);
    expect(h.state.twoFactorPendingSecretEncrypted).not.toBeNull();

    // Simulate general transaction error.
    h.setFailAtomicAudit(false);
    h.setFailConfirmTx(true);
    await expect(
      confirmAdminMfaEnrollment(auth, code, null, h.deps),
    ).rejects.toThrow("simulated confirm transaction error");
    expect(h.state.twoFactorEnabledAt).toBeNull();

    // Retry after transient failure succeeds and delivers 10 recovery codes once.
    h.setFailConfirmTx(false);
    const confirmed = await confirmAdminMfaEnrollment(auth, code, null, h.deps);
    expect(confirmed.verified).toBe(true);
    expect(confirmed.recoveryCodes).toHaveLength(10);
    expect(h.state.twoFactorEnabledAt).not.toBeNull();
    expect(h.state.recoveryHashes.size).toBe(10);
  });

  test("rejects invalid confirm codes and expired pending secrets", async () => {
    const h = createHarness();
    const auth = makeAuth();
    await startAdminMfaEnrollment(auth, null, h.deps);

    await expect(
      confirmAdminMfaEnrollment(auth, "000000", null, h.deps),
    ).rejects.toBeInstanceOf(AdminMfaError);
    expect(h.state.twoFactorEnabledAt).toBeNull();

    h.advanceMs(16 * 60 * 1000);
    const encrypted = h.state.twoFactorPendingSecretEncrypted;
    if (!encrypted) throw new Error("expected pending secret");
    const { secretBase32: secret } = decryptMfaSecret(
      encrypted,
      { current: TEST_KEY },
      ADMIN_ID,
    );
    const code = generateTotpCode(secret, 1_700_000_000_000 + 16 * 60 * 1000);
    await expect(
      confirmAdminMfaEnrollment(auth, code, null, h.deps),
    ).rejects.toMatchObject({ code: "mfa_enrollment_expired" });
  });

  test("verifies TOTP, rejects replayed step, and accepts next step", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const auth = makeAuth();
    const setup = await startAdminMfaEnrollment(auth, null, h.deps);
    const enrollCode = generateTotpCode(setup.secret, start);
    await confirmAdminMfaEnrollment(auth, enrollCode, null, h.deps);

    await expect(
      verifyAdminMfa(auth, { code: enrollCode }, null, h.deps),
    ).rejects.toMatchObject({ code: "mfa_invalid_code" });

    h.advanceMs(30_000);
    const nextCode = generateTotpCode(setup.secret, start + 30_000);
    await expect(
      verifyAdminMfa(auth, { code: nextCode }, null, h.deps),
    ).resolves.toEqual({ verified: true, method: "totp" });

    await expect(
      verifyAdminMfa(auth, { code: nextCode }, null, h.deps),
    ).rejects.toMatchObject({ code: "mfa_invalid_code" });
  });

  test("recovery code is single-use and concurrent reuse allows only one success", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const auth = makeAuth();
    const setup = await startAdminMfaEnrollment(auth, null, h.deps);
    const confirmed = await confirmAdminMfaEnrollment(
      auth,
      generateTotpCode(setup.secret, start),
      null,
      h.deps,
    );
    const rc = confirmed.recoveryCodes[0];
    if (!rc) throw new Error("expected recovery code");

    expect(
      h.state.recoveryHashes.has(await hashRecoveryCode(rc, ADMIN_ID)),
    ).toBe(true);

    const results = await Promise.allSettled([
      verifyAdminMfa(auth, { recoveryCode: rc }, null, h.deps),
      verifyAdminMfa(auth, { recoveryCode: rc }, null, h.deps),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);

    await expect(
      verifyAdminMfa(auth, { recoveryCode: rc }, null, h.deps),
    ).rejects.toMatchObject({ code: "mfa_invalid_code" });
  });

  test("MFA-004: reset enforces admin role at service layer and writes single atomic audit entry", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const adminAuth = makeAuth({ mfaEnrolled: true, twoFactorVerified: true });
    const setup = await startAdminMfaEnrollment(adminAuth, null, h.deps);
    await confirmAdminMfaEnrollment(
      adminAuth,
      generateTotpCode(setup.secret, start),
      null,
      h.deps,
    );

    h.advanceMs(30_000);
    const freshCode = generateTotpCode(setup.secret, start + 30_000);

    // Direct service invocation by staff must be rejected even with verified MFA.
    await expect(
      resetOwnAdminMfa(
        makeAuth({
          role: "staff",
          actor: { kind: "staff", adminUserId: ADMIN_ID },
          mfaEnrolled: true,
          twoFactorVerified: true,
        }),
        { code: freshCode },
        null,
        h.deps,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(h.sessionsCleared()).toBe(0);

    // Unverified admin rejected.
    await expect(
      resetOwnAdminMfa(
        makeAuth({ mfaEnrolled: true, twoFactorVerified: false }),
        { code: freshCode },
        null,
        h.deps,
      ),
    ).rejects.toMatchObject({ code: "mfa_invalid_code" });
    expect(h.sessionsCleared()).toBe(0);

    const beforeAuditLen = h.auditEvents.length;
    await expect(
      resetOwnAdminMfa(adminAuth, { code: freshCode }, null, h.deps),
    ).resolves.toEqual({ reset: true });
    expect(h.sessionsCleared()).toBe(1);
    expect(h.auditEvents.slice(beforeAuditLen)).toEqual([
      { action: "mfa.reset", changes: { method: "totp" } },
    ]);
  });

  test("every credential read presents the caller's own session token hash", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const auth = makeAuth();
    const setup = await startAdminMfaEnrollment(auth, null, h.deps);
    await confirmAdminMfaEnrollment(
      auth,
      generateTotpCode(setup.secret, start),
      null,
      h.deps,
    );
    h.advanceMs(30_000);
    await verifyAdminMfa(
      auth,
      { code: generateTotpCode(setup.secret, start + 30_000) },
      null,
      h.deps,
    );
    expect(h.credentialReads.length).toBeGreaterThanOrEqual(3);
    for (const read of h.credentialReads) {
      expect(read).toEqual({
        adminUserId: ADMIN_ID,
        sessionTokenHash: SESSION_HASH,
      });
    }
  });

  test("key rotation: a secret under the previous key verifies and is re-encrypted under the current key", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const auth = makeAuth({ mfaEnrolled: true });
    const secret = "JBSWY3DPEHPK3PXP";
    const oldEnvelope = encryptMfaSecret(secret, PREVIOUS_KEY, ADMIN_ID);
    h.state.twoFactorEnabledAt = new Date(start - 60_000);
    h.state.twoFactorSecretEncrypted = oldEnvelope;
    const code = generateTotpCode(secret, start);

    // Without the previous key configured, the old envelope fails closed.
    await expect(
      verifyAdminMfa(auth, { code }, null, h.deps),
    ).rejects.toThrow();
    expect(h.state.twoFactorSecretEncrypted).toBe(oldEnvelope);

    const rotating = {
      ...h.deps,
      keyring: { current: TEST_KEY, previous: PREVIOUS_KEY },
    };
    await expect(
      verifyAdminMfa(auth, { code }, null, rotating),
    ).resolves.toEqual({ verified: true, method: "totp" });
    const rewritten = h.state.twoFactorSecretEncrypted;
    expect(rewritten).not.toBe(oldEnvelope);
    expect(rewritten?.startsWith(`v3:${mfaKeyId(TEST_KEY)}:`)).toBe(true);
    // The rewritten envelope opens with the current key alone.
    expect(
      decryptMfaSecret(rewritten ?? "", { current: TEST_KEY }, ADMIN_ID),
    ).toEqual({ secretBase32: secret, needsReencrypt: false });
    expect(h.auditEvents.map((e) => e.action)).toEqual([
      "mfa.verify_succeeded",
      "mfa.secret_reencrypted",
    ]);

    // A later verify under the current key does not rewrite again.
    h.advanceMs(30_000);
    await verifyAdminMfa(
      auth,
      { code: generateTotpCode(secret, start + 30_000) },
      null,
      rotating,
    );
    expect(h.state.twoFactorSecretEncrypted).toBe(rewritten);
  });

  test("key rotation: confirming a pending secret made under the previous key stores it under the current key", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const auth = makeAuth();
    const setup = await startAdminMfaEnrollment(auth, null, {
      ...h.deps,
      keyring: { current: PREVIOUS_KEY },
    });
    await confirmAdminMfaEnrollment(
      auth,
      generateTotpCode(setup.secret, start),
      null,
      { ...h.deps, keyring: { current: TEST_KEY, previous: PREVIOUS_KEY } },
    );
    expect(
      h.state.twoFactorSecretEncrypted?.startsWith(`v3:${mfaKeyId(TEST_KEY)}:`),
    ).toBe(true);
  });

  test("a failed TOTP check under the previous key does not re-encrypt", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const auth = makeAuth({ mfaEnrolled: true });
    const oldEnvelope = encryptMfaSecret(
      "JBSWY3DPEHPK3PXP",
      PREVIOUS_KEY,
      ADMIN_ID,
    );
    h.state.twoFactorEnabledAt = new Date(start - 60_000);
    h.state.twoFactorSecretEncrypted = oldEnvelope;
    await expect(
      verifyAdminMfa(auth, { code: "000000" }, null, {
        ...h.deps,
        keyring: { current: TEST_KEY, previous: PREVIOUS_KEY },
      }),
    ).rejects.toMatchObject({ code: "mfa_invalid_code" });
    expect(h.state.twoFactorSecretEncrypted).toBe(oldEnvelope);
  });

  test("recovery codes keep working across a key rotation", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const auth = makeAuth();
    const setup = await startAdminMfaEnrollment(auth, null, {
      ...h.deps,
      keyring: { current: PREVIOUS_KEY },
    });
    const confirmed = await confirmAdminMfaEnrollment(
      auth,
      generateTotpCode(setup.secret, start),
      null,
      { ...h.deps, keyring: { current: PREVIOUS_KEY } },
    );
    const rc = confirmed.recoveryCodes[0];
    if (!rc) throw new Error("expected recovery code");
    // After rotation with the old key fully removed, the code still verifies.
    await expect(
      verifyAdminMfa(auth, { recoveryCode: rc }, null, {
        ...h.deps,
        keyring: { current: TEST_KEY },
      }),
    ).resolves.toEqual({ verified: true, method: "recovery" });
  });
  test("fails closed when rate limiter reports limited or unavailable", async () => {
    const h = createHarness();
    const auth = makeAuth();

    h.setRateLimit("limited");
    await expect(
      startAdminMfaEnrollment(auth, null, h.deps),
    ).rejects.toMatchObject({ code: "rate_limited" });

    h.setRateLimit("unavailable");
    await expect(
      startAdminMfaEnrollment(auth, null, h.deps),
    ).rejects.toMatchObject({ code: "service_unavailable" });
  });
});
