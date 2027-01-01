import "server-only";

import { sql } from "drizzle-orm";
import { z } from "zod";

import type { DbTransaction } from "@/server/db/client";

const credentialsRowSchema = z.object({
  two_factor_enabled_at: z.coerce.date().nullable(),
  two_factor_secret_encrypted: z.string().nullable(),
  two_factor_pending_secret_encrypted: z.string().nullable(),
  two_factor_pending_expires_at: z.coerce.date().nullable(),
  two_factor_last_step: z.coerce.number().int().nonnegative().nullable(),
  updated_at: z.coerce.date(),
});

const boolRowSchema = z.object({ result: z.boolean() });

export type MfaCredentials = {
  twoFactorEnabledAt: Date | null;
  twoFactorSecretEncrypted: string | null;
  twoFactorPendingSecretEncrypted: string | null;
  twoFactorPendingExpiresAt: Date | null;
  twoFactorLastStep: number | null;
  updatedAt: Date;
};

/** Must run inside withDbActor({ kind: "system" }, ...). */
export async function getMfaCredentials(
  tx: DbTransaction,
  adminUserId: string,
  sessionTokenHash: string,
): Promise<MfaCredentials | null> {
  // The database function only answers when the session hash belongs to the
  // target admin's own live customer session; a caller that merely sets
  // app.actor='system' cannot read another admin's ciphertext.
  if (typeof sessionTokenHash !== "string" || sessionTokenHash.length === 0) {
    return null;
  }
  const rows = z
    .array(credentialsRowSchema)
    .max(1)
    .parse(
      await tx.execute(sql`
        select
          two_factor_enabled_at,
          two_factor_secret_encrypted,
          two_factor_pending_secret_encrypted,
          two_factor_pending_expires_at,
          two_factor_last_step,
          updated_at
        from public.mfa_get_credentials(${adminUserId}::uuid, ${sessionTokenHash})
      `),
    );
  const [row] = rows;
  if (!row) return null;
  return {
    twoFactorEnabledAt: row.two_factor_enabled_at,
    twoFactorSecretEncrypted: row.two_factor_secret_encrypted,
    twoFactorPendingSecretEncrypted: row.two_factor_pending_secret_encrypted,
    twoFactorPendingExpiresAt: row.two_factor_pending_expires_at,
    twoFactorLastStep: row.two_factor_last_step,
    updatedAt: row.updated_at,
  };
}

export async function setPendingMfaSecret(
  tx: DbTransaction,
  input: { adminUserId: string; secretEncrypted: string; expiresAt: Date },
): Promise<boolean> {
  const [row] = z
    .array(boolRowSchema)
    .length(1)
    .parse(
      await tx.execute(sql`
        select public.mfa_set_pending_secret(
          ${input.adminUserId}::uuid,
          ${input.secretEncrypted},
          ${input.expiresAt.toISOString()}::timestamptz
        ) as result
      `),
    );
  return row?.result === true;
}

export async function confirmMfaEnrollmentDb(
  tx: DbTransaction,
  input: {
    adminUserId: string;
    sessionTokenHash: string;
    step: number;
    recoveryHashes: string[];
  },
): Promise<boolean> {
  const hashesLiteral = `{${input.recoveryHashes.join(",")}}`;
  const [row] = z
    .array(boolRowSchema)
    .length(1)
    .parse(
      await tx.execute(sql`
        select public.mfa_confirm_enrollment(
          ${input.adminUserId}::uuid,
          ${input.sessionTokenHash},
          ${input.step}::bigint,
          ${hashesLiteral}::text[]
        ) as result
      `),
    );
  return row?.result === true;
}

/**
 * Rewrites the stored envelope under a rotated encryption key. Requires the
 * same system actor, the same admin, and that admin's own MFA-verified
 * session; PostgreSQL writes the mfa.secret_reencrypted audit row atomically.
 */
export async function reencryptMfaSecret(
  tx: DbTransaction,
  input: {
    adminUserId: string;
    sessionTokenHash: string;
    expectedSecretEncrypted: string;
    replacementSecretEncrypted: string;
  },
): Promise<boolean> {
  const [row] = z
    .array(boolRowSchema)
    .length(1)
    .parse(
      await tx.execute(sql`
        select public.mfa_reencrypt_secret(
          ${input.adminUserId}::uuid,
          ${input.sessionTokenHash},
          ${input.expectedSecretEncrypted},
          ${input.replacementSecretEncrypted}
        ) as result
      `),
    );
  return row?.result === true;
}
/** Always records mfa.verify_succeeded atomically inside PostgreSQL. */
export async function recordTotpVerificationDb(
  tx: DbTransaction,
  input: {
    adminUserId: string;
    sessionTokenHash: string;
    step: number;
  },
): Promise<boolean> {
  const [row] = z
    .array(boolRowSchema)
    .length(1)
    .parse(
      await tx.execute(sql`
        select public.mfa_record_totp_verification(
          ${input.adminUserId}::uuid,
          ${input.sessionTokenHash},
          ${input.step}::bigint
        ) as result
      `),
    );
  return row?.result === true;
}

/** Always records mfa.recovery_used atomically inside PostgreSQL. */
export async function consumeRecoveryCodeDb(
  tx: DbTransaction,
  input: {
    adminUserId: string;
    sessionTokenHash: string;
    codeHash: string;
  },
): Promise<boolean> {
  const [row] = z
    .array(boolRowSchema)
    .length(1)
    .parse(
      await tx.execute(sql`
        select public.mfa_consume_recovery_code(
          ${input.adminUserId}::uuid,
          ${input.sessionTokenHash},
          ${input.codeHash}
        ) as result
      `),
    );
  return row?.result === true;
}

/**
 * Atomic admin self-reset requiring verified session + fresh TOTP or recovery
 * step-up proof inside PostgreSQL. Always records mfa.reset atomically.
 * Staff accounts and 'owner' method are rejected at the database boundary.
 */
export async function selfResetMfaAccountDb(
  tx: DbTransaction,
  input:
    | {
        adminUserId: string;
        sessionTokenHash: string;
        method: "totp";
        step: number;
      }
    | {
        adminUserId: string;
        sessionTokenHash: string;
        method: "recovery";
        codeHash: string;
      },
): Promise<boolean> {
  const step = input.method === "totp" ? input.step : null;
  const codeHash = input.method === "recovery" ? input.codeHash : null;
  const [row] = z
    .array(boolRowSchema)
    .length(1)
    .parse(
      await tx.execute(sql`
        select public.mfa_self_reset_account(
          ${input.adminUserId}::uuid,
          ${input.sessionTokenHash},
          ${input.method}::text,
          ${step}::bigint,
          ${codeHash}::text
        ) as result
      `),
    );
  return row?.result === true;
}
