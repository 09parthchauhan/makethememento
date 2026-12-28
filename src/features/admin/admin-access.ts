import "server-only";

import { resolveRuntimeMode } from "@/lib/mock-mode";

export type AdminAccess =
  | {
      kind: "authorized";
      role: "admin" | "staff";
      twoFactorVerified: boolean;
    }
  | { kind: "unavailable" }
  | { kind: "unauthenticated" }
  | { kind: "forbidden" }
  | { kind: "error" };

/**
 * Resolves server-side staff/admin access without trusting client state.
 * In development MOCK_MODE=true, returns unavailable BEFORE importing
 * auth/env modules so module evaluation never throws in mock mode.
 * Note: requireStaffOrAdmin() reports twoFactorVerified without enforcing it yet.
 */
export async function resolveAdminAccess(): Promise<AdminAccess> {
  if (resolveRuntimeMode(process.env) === "mock") {
    return { kind: "unavailable" };
  }
  try {
    const { requireStaffOrAdmin } = await import("@/server/auth/guards");
    const auth = await requireStaffOrAdmin();
    return {
      kind: "authorized",
      role: auth.role,
      twoFactorVerified: auth.twoFactorVerified,
    };
  } catch (error) {
    const { ForbiddenError, UnauthenticatedError } =
      await import("@/server/auth/errors");
    if (error instanceof UnauthenticatedError) {
      return { kind: "unauthenticated" };
    }
    if (error instanceof ForbiddenError) {
      return { kind: "forbidden" };
    }
    return { kind: "error" };
  }
}
