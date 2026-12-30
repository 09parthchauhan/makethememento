import "server-only";

import { resolveRuntimeMode } from "@/lib/mock-mode";

export type AdminAccess =
  | {
      kind: "authorized";
      role: "admin" | "staff";
      twoFactorVerified: boolean;
      mfaEnrolled: boolean;
    }
  | {
      kind: "mfa_required";
      role: "admin" | "staff";
      enrolled: boolean;
    }
  | { kind: "unavailable" }
  | { kind: "unauthenticated" }
  | { kind: "forbidden" }
  | { kind: "error" };

/**
 * Resolves server-side staff/admin access without trusting client state.
 * In development MOCK_MODE=true, returns unavailable BEFORE importing
 * auth/env modules so module evaluation never throws in mock mode.
 */
export async function resolveAdminAccess(): Promise<AdminAccess> {
  if (resolveRuntimeMode(process.env) === "mock") {
    return { kind: "unavailable" };
  }
  try {
    const { requirePrivilegedIdentity, requireStaffOrAdmin } =
      await import("@/server/auth/guards");
    const auth = await requireStaffOrAdmin();
    // Keep mfaEnrolled accurate even during Phase A (ADMIN_MFA_ENFORCED=false).
    let mfaEnrolled = auth.twoFactorVerified;
    if (!mfaEnrolled) {
      const identity = await requirePrivilegedIdentity();
      mfaEnrolled = identity.mfaEnrolled;
    }
    return {
      kind: "authorized",
      role: auth.role,
      twoFactorVerified: auth.twoFactorVerified,
      mfaEnrolled,
    };
  } catch (error) {
    const { ForbiddenError, MfaRequiredError, UnauthenticatedError } =
      await import("@/server/auth/errors");
    if (error instanceof UnauthenticatedError) {
      return { kind: "unauthenticated" };
    }
    if (error instanceof MfaRequiredError) {
      return {
        kind: "mfa_required",
        role: error.role,
        enrolled: error.enrolled,
      };
    }
    if (error instanceof ForbiddenError) {
      return { kind: "forbidden" };
    }
    return { kind: "error" };
  }
}
