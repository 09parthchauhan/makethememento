import "server-only";

import { cookies } from "next/headers";

import { env, isAdminMfaEnforced } from "@/lib/env";
import { assertBackendServicesAvailable } from "@/lib/mock-mode";
import { withDbActor } from "@/server/db/client";

import { sessionCookieName } from "./auth-options";
import {
  ForbiddenError,
  MfaRequiredError,
  UnauthenticatedError,
} from "./errors";
import { getGuestSession } from "./guest-session";
import { readSessionToken } from "./session-cookie";
import {
  loadSessionContext,
  PRIVILEGED_SESSION_MAX_AGE_SECONDS,
  type SessionContext,
} from "./session-store";
import { hashToken, isGeneratedToken } from "./tokens";

export type CustomerAuth = {
  customerId: string;
  actor: { kind: "customer"; customerId: string; guestSessionHash?: string };
};

export type PrivilegedIdentityAuth = {
  role: "staff" | "admin";
  adminUserId: string;
  customerId: string;
  email: string;
  sessionTokenHash: string;
  actor: { kind: "staff" | "admin"; adminUserId: string };
  mfaEnrolled: boolean;
  twoFactorVerified: boolean;
};

export type StaffOrAdminAuth = {
  role: "staff" | "admin";
  adminUserId: string;
  customerId: string;
  actor: { kind: "staff" | "admin"; adminUserId: string };
  twoFactorVerified: boolean;
};

type AuthenticatedSession = {
  context: SessionContext;
  tokenHash: string;
};

/**
 * The signed-in session from the Auth.js cookie (including chunked cookies,
 * matching Auth.js SessionStore parity). Expiry is judged by the database clock.
 * These checks do not extend the session.
 */
async function currentSession(): Promise<AuthenticatedSession> {
  assertBackendServicesAvailable(process.env);
  const token = readSessionToken(
    (await cookies()).getAll(),
    sessionCookieName(env.APP_URL),
  );
  if (token === undefined || !isGeneratedToken(token)) {
    throw new UnauthenticatedError();
  }
  const tokenHash = hashToken(token);
  const context = await withDbActor({ kind: "system" }, (tx) =>
    loadSessionContext(tx, tokenHash),
  );
  if (!context || context.session.expires <= context.now) {
    throw new UnauthenticatedError();
  }
  return { context, tokenHash };
}

/**
 * Evaluates whether a privileged session holds a valid, fresh MFA verification.
 * Fails closed on null, missing, pre-session, pre-role-update, future, or
 * expired verification timestamps.
 */
export function hasFreshMfaVerification(context: SessionContext): boolean {
  const { admin, session, now } = context;
  if (!admin || admin.twoFactorEnabledAt === null) return false;
  const verifiedAt = session.twoFactorVerifiedAt;
  if (verifiedAt === null) return false;
  const verifiedMs = verifiedAt.getTime();
  const nowMs = now.getTime();
  if (!Number.isFinite(verifiedMs) || !Number.isFinite(nowMs)) return false;
  if (verifiedMs > nowMs) return false;
  if (verifiedMs < session.createdAt.getTime()) return false;
  if (verifiedMs <= admin.updatedAt.getTime()) return false;
  if (nowMs - verifiedMs >= PRIVILEGED_SESSION_MAX_AGE_SECONDS * 1000) {
    return false;
  }
  return true;
}

/**
 * A signed-in customer (staff and admins are customers too). The actor also
 * carries the hashed guest cookie, if any, so guest designs can be claimed.
 */
export async function requireCustomer(): Promise<CustomerAuth> {
  const { context } = await currentSession();
  const guest = await getGuestSession();
  return {
    customerId: context.customer.id,
    actor: guest
      ? {
          kind: "customer",
          customerId: context.customer.id,
          guestSessionHash: guest.guestSessionHash,
        }
      : { kind: "customer", customerId: context.customer.id },
  };
}

/**
 * Narrowly scoped pre-MFA guard used ONLY by /admin/mfa and MFA setup/verify
 * endpoints. Never grants access to general admin or catalogue routes.
 */
export async function requirePrivilegedIdentity(): Promise<PrivilegedIdentityAuth> {
  const { context, tokenHash } = await currentSession();
  const { customer, session, admin, now } = context;
  if (!admin) throw new ForbiddenError();
  // Sessions from before the role was granted or last changed (for example
  // an email-link session, or one from while the row was disabled) must sign
  // in again, which for staff and admins is possible only with Google.
  if (session.createdAt <= admin.updatedAt) throw new UnauthenticatedError();
  const age = now.getTime() - session.createdAt.getTime();
  if (age >= PRIVILEGED_SESSION_MAX_AGE_SECONDS * 1000) {
    throw new UnauthenticatedError();
  }
  return {
    role: admin.role,
    adminUserId: admin.id,
    customerId: customer.id,
    email: customer.email,
    sessionTokenHash: tokenHash,
    actor: { kind: admin.role, adminUserId: admin.id },
    mfaEnrolled: admin.twoFactorEnabledAt !== null,
    twoFactorVerified: hasFreshMfaVerification(context),
  };
}

/**
 * Single-query staff/admin check returning mfaEnrolled alongside the standard
 * auth fields (avoids a duplicate session lookup in resolveAdminAccess during
 * Phase A rollout when ADMIN_MFA_ENFORCED=false).
 */
export async function resolveStaffOrAdminAccess(): Promise<
  StaffOrAdminAuth & { mfaEnrolled: boolean }
> {
  const { context } = await currentSession();
  const { customer, session, admin, now } = context;
  if (!admin) throw new ForbiddenError();
  if (session.createdAt <= admin.updatedAt) throw new UnauthenticatedError();
  const age = now.getTime() - session.createdAt.getTime();
  if (age >= PRIVILEGED_SESSION_MAX_AGE_SECONDS * 1000) {
    throw new UnauthenticatedError();
  }
  const mfaEnrolled = admin.twoFactorEnabledAt !== null;
  const twoFactorVerified = hasFreshMfaVerification(context);
  if (isAdminMfaEnforced(env.ADMIN_MFA_ENFORCED) && !twoFactorVerified) {
    throw new MfaRequiredError({
      role: admin.role,
      enrolled: mfaEnrolled,
    });
  }
  return {
    role: admin.role,
    adminUserId: admin.id,
    customerId: customer.id,
    actor: { kind: admin.role, adminUserId: admin.id },
    mfaEnrolled,
    twoFactorVerified,
  };
}

/**
 * A signed-in staff member or admin. Enforces fresh MFA verification by default
 * (unless the server-only rollout flag ADMIN_MFA_ENFORCED is explicitly "false").
 */
export async function requireStaffOrAdmin(): Promise<StaffOrAdminAuth> {
  const access = await resolveStaffOrAdminAccess();
  return {
    role: access.role,
    adminUserId: access.adminUserId,
    customerId: access.customerId,
    actor: access.actor,
    twoFactorVerified: access.twoFactorVerified,
  };
}

/** A signed-in admin; staff are refused. */
export async function requireAdmin(): Promise<StaffOrAdminAuth> {
  const auth = await requireStaffOrAdmin();
  if (auth.role !== "admin") throw new ForbiddenError();
  return auth;
}

/**
 * Single-query MFA-verified admin identity guard (used by POST /api/admin/mfa/reset).
 * Always enforces role === "admin" AND fresh MFA verification regardless of
 * the ADMIN_MFA_ENFORCED rollout flag, eliminating any double-lookup TOCTOU window.
 */
export async function requireVerifiedAdminIdentity(): Promise<PrivilegedIdentityAuth> {
  const { context, tokenHash } = await currentSession();
  const { customer, session, admin, now } = context;
  if (!admin) throw new ForbiddenError();
  if (session.createdAt <= admin.updatedAt) throw new UnauthenticatedError();
  const age = now.getTime() - session.createdAt.getTime();
  if (age >= PRIVILEGED_SESSION_MAX_AGE_SECONDS * 1000) {
    throw new UnauthenticatedError();
  }
  if (admin.role !== "admin") throw new ForbiddenError();
  const mfaEnrolled = admin.twoFactorEnabledAt !== null;
  const twoFactorVerified = hasFreshMfaVerification(context);
  if (!twoFactorVerified) {
    throw new MfaRequiredError({ role: admin.role, enrolled: mfaEnrolled });
  }
  return {
    role: admin.role,
    adminUserId: admin.id,
    customerId: customer.id,
    email: customer.email,
    sessionTokenHash: tokenHash,
    actor: { kind: admin.role, adminUserId: admin.id },
    mfaEnrolled,
    twoFactorVerified,
  };
}
