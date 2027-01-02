import "server-only";

import { env } from "@/lib/env";
import { ForbiddenError } from "@/server/auth/errors";
import type { PrivilegedIdentityAuth } from "@/server/auth/guards";
import {
  createMfaRateLimiter,
  createUpstashMfaLimiters,
  type MfaRateLimitResult,
  type MfaRateLimitScope,
} from "@/server/auth/mfa-rate-limit";
import {
  confirmMfaEnrollmentDb,
  consumeRecoveryCodeDb,
  getMfaCredentials,
  reencryptMfaSecret,
  recordTotpVerificationDb,
  selfResetMfaAccountDb,
  setPendingMfaSecret,
  type MfaCredentials,
} from "@/server/auth/mfa-store";
import {
  buildOtpAuthUri,
  decryptMfaSecret,
  type DecryptedMfaSecret,
  encryptMfaSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  type MfaKeyring,
  normalizeRecoveryCode,
  PENDING_ENROLLMENT_TTL_MS,
  verifyTotpCode,
} from "@/server/auth/totp";
import { withDbActor, type DbTransaction } from "@/server/db/client";
import { insertAdminAuditEntry } from "@/server/db/insert";
import type { MfaVerifyBody } from "@/server/validators/mfa";

export type MfaServiceErrorCode =
  | "rate_limited"
  | "service_unavailable"
  | "mfa_already_enabled"
  | "mfa_not_enrolled"
  | "mfa_enrollment_expired"
  | "mfa_invalid_code";

export class AdminMfaError extends Error {
  readonly code: MfaServiceErrorCode;

  constructor(code: MfaServiceErrorCode) {
    super(code);
    this.name = "AdminMfaError";
    this.code = code;
  }
}

export type AdminMfaDeps = {
  keyring: MfaKeyring;
  nowMs: () => number;
  checkRateLimit: (input: {
    scope: MfaRateLimitScope;
    adminUserId: string;
    ip: string | null;
  }) => Promise<MfaRateLimitResult>;
  runAsSystem: <T>(fn: (tx: DbTransaction) => Promise<T>) => Promise<T>;
  recordAudit: (
    auth: PrivilegedIdentityAuth,
    action: string,
    changes: Record<string, unknown>,
  ) => Promise<void>;
  store: {
    getCredentials: typeof getMfaCredentials;
    setPendingSecret: typeof setPendingMfaSecret;
    confirmEnrollment: typeof confirmMfaEnrollmentDb;
    recordTotpVerification: typeof recordTotpVerificationDb;
    consumeRecoveryCode: typeof consumeRecoveryCodeDb;
    reencryptSecret: typeof reencryptMfaSecret;
    selfResetAccount: typeof selfResetMfaAccountDb;
  };
};

let defaultCheckLimit: ReturnType<typeof createMfaRateLimiter> | undefined;

export function createDefaultAdminMfaDeps(): AdminMfaDeps {
  defaultCheckLimit ??= createMfaRateLimiter({
    limiters: createUpstashMfaLimiters({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN,
    }),
    secret: env.AUTH_SECRET,
  });
  return {
    keyring: {
      current: env.TWO_FACTOR_ENCRYPTION_KEY,
      previous: env.TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS ?? null,
    },
    nowMs: () => Date.now(),
    checkRateLimit: defaultCheckLimit,
    runAsSystem: (fn) => withDbActor({ kind: "system" }, fn),
    recordAudit: (auth, action, changes) =>
      withDbActor(auth.actor, (tx) =>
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

async function enforceLimit(
  deps: AdminMfaDeps,
  scope: MfaRateLimitScope,
  auth: PrivilegedIdentityAuth,
  ip: string | null,
): Promise<void> {
  const result = await deps.checkRateLimit({
    scope,
    adminUserId: auth.adminUserId,
    ip,
  });
  if (result === "limited") throw new AdminMfaError("rate_limited");
  if (result === "unavailable") throw new AdminMfaError("service_unavailable");
}

function isPendingValid(creds: MfaCredentials, nowMs: number): boolean {
  return (
    creds.twoFactorPendingSecretEncrypted !== null &&
    creds.twoFactorPendingExpiresAt !== null &&
    creds.twoFactorPendingExpiresAt.getTime() > nowMs
  );
}

function decryptWithPolicy(
  deps: AdminMfaDeps,
  envelope: string,
  adminUserId: string,
): DecryptedMfaSecret {
  return decryptMfaSecret(envelope, deps.keyring, adminUserId);
}

export async function startAdminMfaEnrollment(
  auth: PrivilegedIdentityAuth,
  ip: string | null,
  deps: AdminMfaDeps = createDefaultAdminMfaDeps(),
): Promise<{ secret: string; otpauthUri: string; expiresAt: string }> {
  await enforceLimit(deps, "enroll", auth, ip);

  const secret = generateTotpSecret();
  const secretEncrypted = encryptMfaSecret(
    secret,
    deps.keyring.current,
    auth.adminUserId,
  );
  const expiresAt = new Date(deps.nowMs() + PENDING_ENROLLMENT_TTL_MS);

  const saved = await deps.runAsSystem(async (tx) => {
    const creds = await deps.store.getCredentials(
      tx,
      auth.adminUserId,
      auth.sessionTokenHash,
    );
    if (!creds) throw new AdminMfaError("mfa_invalid_code");
    if (creds.twoFactorEnabledAt !== null) {
      throw new AdminMfaError("mfa_already_enabled");
    }
    return deps.store.setPendingSecret(tx, {
      adminUserId: auth.adminUserId,
      secretEncrypted,
      expiresAt,
    });
  });

  if (!saved) throw new AdminMfaError("mfa_already_enabled");

  // Never log secrets, otpauth URI, or OTP values.
  await deps.recordAudit(auth, "mfa.enroll_started", {
    expiresAt: expiresAt.toISOString(),
  });

  return {
    secret,
    otpauthUri: buildOtpAuthUri({
      secretBase32: secret,
      accountEmail: auth.email,
    }),
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * Confirms enrollment atomically inside one DB transaction: mfa_confirm_enrollment
 * validates exact 10 unique 1-D recovery hashes, promotes the pending secret,
 * marks the session MFA-verified, and inserts mfa.enroll_confirmed together.
 */
export async function confirmAdminMfaEnrollment(
  auth: PrivilegedIdentityAuth,
  code: string,
  ip: string | null,
  deps: AdminMfaDeps = createDefaultAdminMfaDeps(),
): Promise<{ verified: true; recoveryCodes: string[] }> {
  await enforceLimit(deps, "verify", auth, ip);

  const nowMs = deps.nowMs();
  const recoveryCodes = generateRecoveryCodes();
  const recoveryHashes = await Promise.all(
    recoveryCodes.map((c) => hashRecoveryCode(c, auth.adminUserId)),
  );

  const outcome = await deps.runAsSystem(async (tx) => {
    const creds = await deps.store.getCredentials(
      tx,
      auth.adminUserId,
      auth.sessionTokenHash,
    );
    if (!creds) return "invalid" as const;
    if (creds.twoFactorEnabledAt !== null) return "already_enabled" as const;
    if (!isPendingValid(creds, nowMs)) return "expired" as const;
    const encrypted = creds.twoFactorPendingSecretEncrypted;
    if (!encrypted) return "expired" as const;

    const { secretBase32, needsReencrypt } = decryptWithPolicy(
      deps,
      encrypted,
      auth.adminUserId,
    );
    const check = verifyTotpCode({
      secretBase32,
      code,
      nowMs,
      lastStep: creds.twoFactorLastStep,
    });
    if (!check.valid) return "invalid" as const;

    if (needsReencrypt) {
      // The pending secret was written under the previous key; rewrite it
      // under the current key so the promoted enrollment is current.
      const pendingExpiresAt = creds.twoFactorPendingExpiresAt;
      if (!pendingExpiresAt) return "expired" as const;
      const reEncrypted = encryptMfaSecret(
        secretBase32,
        deps.keyring.current,
        auth.adminUserId,
      );
      const moved = await deps.store.setPendingSecret(tx, {
        adminUserId: auth.adminUserId,
        secretEncrypted: reEncrypted,
        expiresAt: pendingExpiresAt,
      });
      if (!moved) return "already_enabled" as const;
    }

    const ok = await deps.store.confirmEnrollment(tx, {
      adminUserId: auth.adminUserId,
      sessionTokenHash: auth.sessionTokenHash,
      step: check.step,
      recoveryHashes,
    });
    return ok ? ("confirmed" as const) : ("expired" as const);
  });

  if (outcome === "already_enabled") {
    throw new AdminMfaError("mfa_already_enabled");
  }
  if (outcome === "expired") {
    throw new AdminMfaError("mfa_enrollment_expired");
  }
  if (outcome !== "confirmed") {
    await deps.recordAudit(auth, "mfa.verify_failed", {
      phase: "enrollment_confirm",
    });
    throw new AdminMfaError("mfa_invalid_code");
  }

  return { verified: true, recoveryCodes };
}

export async function verifyAdminMfa(
  auth: PrivilegedIdentityAuth,
  body: MfaVerifyBody,
  ip: string | null,
  deps: AdminMfaDeps = createDefaultAdminMfaDeps(),
): Promise<{ verified: true; method: "totp" | "recovery" }> {
  await enforceLimit(deps, "verify", auth, ip);

  const nowMs = deps.nowMs();

  if ("recoveryCode" in body) {
    const normalized = normalizeRecoveryCode(body.recoveryCode);
    if (!normalized) {
      await deps.recordAudit(auth, "mfa.verify_failed", {
        method: "recovery",
      });
      throw new AdminMfaError("mfa_invalid_code");
    }
    const codeHash = await hashRecoveryCode(normalized, auth.adminUserId);
    const outcome = await deps.runAsSystem(async (tx) => {
      const creds = await deps.store.getCredentials(
        tx,
        auth.adminUserId,
        auth.sessionTokenHash,
      );
      if (!creds || creds.twoFactorEnabledAt === null) {
        return "not_enrolled" as const;
      }
      // Audit entry mfa.recovery_used is ALWAYS written inside PostgreSQL.
      const consumed = await deps.store.consumeRecoveryCode(tx, {
        adminUserId: auth.adminUserId,
        sessionTokenHash: auth.sessionTokenHash,
        codeHash,
      });
      return consumed ? ("ok" as const) : ("invalid" as const);
    });

    if (outcome === "not_enrolled") throw new AdminMfaError("mfa_not_enrolled");
    if (outcome !== "ok") {
      await deps.recordAudit(auth, "mfa.verify_failed", {
        method: "recovery",
      });
      throw new AdminMfaError("mfa_invalid_code");
    }
    return { verified: true, method: "recovery" };
  }

  const outcome = await deps.runAsSystem(async (tx) => {
    const creds = await deps.store.getCredentials(
      tx,
      auth.adminUserId,
      auth.sessionTokenHash,
    );
    if (!creds || creds.twoFactorEnabledAt === null) {
      return "not_enrolled" as const;
    }
    const encrypted = creds.twoFactorSecretEncrypted;
    if (!encrypted) return "not_enrolled" as const;

    const { secretBase32, needsReencrypt } = decryptWithPolicy(
      deps,
      encrypted,
      auth.adminUserId,
    );
    const check = verifyTotpCode({
      secretBase32,
      code: body.code,
      nowMs,
      lastStep: creds.twoFactorLastStep,
    });
    if (!check.valid) return "invalid" as const;

    // Audit entry mfa.verify_succeeded is ALWAYS written inside PostgreSQL.
    const recorded = await deps.store.recordTotpVerification(tx, {
      adminUserId: auth.adminUserId,
      sessionTokenHash: auth.sessionTokenHash,
      step: check.step,
    });
    if (recorded && needsReencrypt) {
      // Key rotation: rewrite the envelope under the current key now that
      // the step-up proof succeeded. A failed rewrite is non-fatal; the old
      // envelope stays decryptable while the previous key is configured.
      await deps.store.reencryptSecret(tx, {
        adminUserId: auth.adminUserId,
        sessionTokenHash: auth.sessionTokenHash,
        expectedSecretEncrypted: encrypted,
        replacementSecretEncrypted: encryptMfaSecret(
          secretBase32,
          deps.keyring.current,
          auth.adminUserId,
        ),
      });
    }
    return recorded ? ("ok" as const) : ("invalid" as const);
  });

  if (outcome === "not_enrolled") throw new AdminMfaError("mfa_not_enrolled");
  if (outcome !== "ok") {
    await deps.recordAudit(auth, "mfa.verify_failed", { method: "totp" });
    throw new AdminMfaError("mfa_invalid_code");
  }

  return { verified: true, method: "totp" };
}

/**
 * Self-reset requires an already MFA-verified ADMIN session (enforced at both
 * application and database boundaries) AND a fresh TOTP or recovery code proof.
 * Calls mfa_self_reset_account() atomically with a single mfa.reset audit entry.
 */
export async function resetOwnAdminMfa(
  auth: PrivilegedIdentityAuth,
  body: MfaVerifyBody,
  ip: string | null,
  deps: AdminMfaDeps = createDefaultAdminMfaDeps(),
): Promise<{ reset: true }> {
  if (auth.role !== "admin") {
    throw new ForbiddenError();
  }
  await enforceLimit(deps, "reset", auth, ip);
  if (!auth.twoFactorVerified || !auth.mfaEnrolled) {
    throw new AdminMfaError("mfa_invalid_code");
  }

  const nowMs = deps.nowMs();
  const outcome = await deps.runAsSystem(async (tx) => {
    const creds = await deps.store.getCredentials(
      tx,
      auth.adminUserId,
      auth.sessionTokenHash,
    );
    if (!creds || creds.twoFactorEnabledAt === null) {
      return "not_enrolled" as const;
    }

    if ("recoveryCode" in body) {
      const normalized = normalizeRecoveryCode(body.recoveryCode);
      if (!normalized) return "invalid" as const;
      const codeHash = await hashRecoveryCode(normalized, auth.adminUserId);
      const ok = await deps.store.selfResetAccount(tx, {
        adminUserId: auth.adminUserId,
        sessionTokenHash: auth.sessionTokenHash,
        method: "recovery",
        codeHash,
      });
      return ok ? ("reset" as const) : ("invalid" as const);
    }

    const encrypted = creds.twoFactorSecretEncrypted;
    if (!encrypted) return "not_enrolled" as const;
    const { secretBase32 } = decryptWithPolicy(
      deps,
      encrypted,
      auth.adminUserId,
    );
    const check = verifyTotpCode({
      secretBase32,
      code: body.code,
      nowMs,
      lastStep: creds.twoFactorLastStep,
    });
    if (!check.valid) return "invalid" as const;

    const ok = await deps.store.selfResetAccount(tx, {
      adminUserId: auth.adminUserId,
      sessionTokenHash: auth.sessionTokenHash,
      method: "totp",
      step: check.step,
    });
    return ok ? ("reset" as const) : ("invalid" as const);
  });

  if (outcome === "not_enrolled") throw new AdminMfaError("mfa_not_enrolled");
  if (outcome !== "reset") {
    await deps.recordAudit(auth, "mfa.verify_failed", { phase: "reset" });
    throw new AdminMfaError("mfa_invalid_code");
  }

  return { reset: true };
}
