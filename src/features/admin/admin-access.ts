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
 * Uses resolveStaffOrAdminAccess() so Phase A rollout performs a single DB read.
 */
export async function resolveAdminAccess(): Promise<AdminAccess> {
  if (resolveRuntimeMode(process.env) === "mock") {
    return { kind: "unavailable" };
  }
  try {
    const { resolveStaffOrAdminAccess } = await import("@/server/auth/guards");
    const auth = await resolveStaffOrAdminAccess();
    return {
      kind: "authorized",
      role: auth.role,
      twoFactorVerified: auth.twoFactorVerified,
      mfaEnrolled: auth.mfaEnrolled,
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
