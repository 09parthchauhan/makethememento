import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: {
    UPSTASH_REDIS_REST_URL: "https://redis.invalid",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
    AUTH_SECRET: "test-auth-secret-value-at-least-32-chars",
    TWO_FACTOR_ENCRYPTION_KEY: "WlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlo=",
  },
}));

import type { PrivilegedIdentityAuth } from "@/server/auth/guards";
import {
  decryptMfaSecret,
  generateTotpCode,
  hashRecoveryCode,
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
  const auditEvents: { action: string; changes: Record<string, unknown> }[] =
    [];
  let sessionsCleared = 0;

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
    encryptionKey: TEST_KEY,
    nowMs: () => nowMs,
    checkRateLimit: async () => rateLimitResult,
    runAsSystem: async (fn) => fn({} as DbTransaction),
    recordAudit: async (_auth, action, changes) => {
      auditEvents.push({ action, changes });
    },
    store: {
      getCredentials: async () => ({
        twoFactorEnabledAt: state.twoFactorEnabledAt,
        twoFactorSecretEncrypted: state.twoFactorSecretEncrypted,
        twoFactorPendingSecretEncrypted: state.twoFactorPendingSecretEncrypted,
        twoFactorPendingExpiresAt: state.twoFactorPendingExpiresAt,
        twoFactorLastStep: state.twoFactorLastStep,
        updatedAt: state.updatedAt,
      }),
      setPendingSecret: async (_tx, input) => {
        if (state.twoFactorEnabledAt !== null) return false;
        state.twoFactorPendingSecretEncrypted = input.secretEncrypted;
        state.twoFactorPendingExpiresAt = input.expiresAt;
        return true;
      },
      confirmEnrollment: async (_tx, input) => {
        if (
          state.twoFactorEnabledAt !== null ||
          !state.twoFactorPendingSecretEncrypted ||
          !state.twoFactorPendingExpiresAt ||
          state.twoFactorPendingExpiresAt.getTime() <= nowMs
        ) {
          return false;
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
        return true;
      },
      consumeRecoveryCode: async (_tx, input) => {
        if (state.twoFactorEnabledAt === null) return false;
        if (!state.recoveryHashes.has(input.codeHash)) return false;
        if (state.recoveryHashes.get(input.codeHash) !== null) return false;
        state.recoveryHashes.set(input.codeHash, new Date(nowMs));
        state.sessionVerifiedAt = new Date(nowMs);
        return true;
      },
      resetAccount: async () => {
        state.twoFactorEnabledAt = null;
        state.twoFactorSecretEncrypted = null;
        state.twoFactorPendingSecretEncrypted = null;
        state.twoFactorPendingExpiresAt = null;
        state.twoFactorLastStep = null;
        state.recoveryHashes.clear();
        state.sessionVerifiedAt = null;
        sessionsCleared += 1;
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
    sessionsCleared: () => sessionsCleared,
  };
}

describe("admin MFA service lifecycle", () => {
  test("enrolls, confirms atomically, returns recovery codes once, and logs no secrets", async () => {
    const h = createHarness();
    const auth = makeAuth();

    const setup = await startAdminMfaEnrollment(auth, "203.0.113.1", h.deps);
    expect(setup.otpauthUri).toContain(setup.secret);
    expect(h.state.twoFactorPendingSecretEncrypted).not.toBeNull();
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
    expect(h.state.twoFactorPendingSecretEncrypted).toBeNull();
    expect(h.state.sessionVerifiedAt).not.toBeNull();

    // Active secret cannot be silently overwritten by re-enrollment.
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
    const secret = decryptMfaSecret(encrypted, TEST_KEY);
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

    // Same step is immediately rejected as replayed.
    await expect(
      verifyAdminMfa(auth, { code: enrollCode }, null, h.deps),
    ).rejects.toMatchObject({ code: "mfa_invalid_code" });

    // Advance one 30-second step -> accepted.
    h.advanceMs(30_000);
    const nextCode = generateTotpCode(setup.secret, start + 30_000);
    await expect(
      verifyAdminMfa(auth, { code: nextCode }, null, h.deps),
    ).resolves.toEqual({ verified: true, method: "totp" });

    // Replaying the accepted step fails closed.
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

    expect(h.state.recoveryHashes.has(hashRecoveryCode(rc, TEST_KEY))).toBe(
      true,
    );

    const results = await Promise.allSettled([
      verifyAdminMfa(auth, { recoveryCode: rc }, null, h.deps),
      verifyAdminMfa(auth, { recoveryCode: rc }, null, h.deps),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    await expect(
      verifyAdminMfa(auth, { recoveryCode: rc }, null, h.deps),
    ).rejects.toMatchObject({ code: "mfa_invalid_code" });
  });

  test("reset clears MFA and invalidates sessions only after verified step-up", async () => {
    const start = 1_700_000_000_000;
    const h = createHarness(start);
    const auth = makeAuth({ mfaEnrolled: true, twoFactorVerified: true });
    const setup = await startAdminMfaEnrollment(auth, null, h.deps);
    await confirmAdminMfaEnrollment(
      auth,
      generateTotpCode(setup.secret, start),
      null,
      h.deps,
    );

    h.advanceMs(30_000);
    await expect(
      resetOwnAdminMfa(
        makeAuth({ mfaEnrolled: true, twoFactorVerified: false }),
        { code: generateTotpCode(setup.secret, start + 30_000) },
        null,
        h.deps,
      ),
    ).rejects.toMatchObject({ code: "mfa_invalid_code" });
    expect(h.sessionsCleared()).toBe(0);

    await expect(
      resetOwnAdminMfa(
        auth,
        { code: generateTotpCode(setup.secret, start + 30_000) },
        null,
        h.deps,
      ),
    ).resolves.toEqual({ reset: true });
    expect(h.sessionsCleared()).toBe(1);
    expect(h.state.twoFactorEnabledAt).toBeNull();
    expect(h.state.twoFactorSecretEncrypted).toBeNull();
    expect(h.state.recoveryHashes.size).toBe(0);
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
