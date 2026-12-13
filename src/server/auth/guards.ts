import "server-only";

import { cookies } from "next/headers";

import { env } from "@/lib/env";
import { assertBackendServicesAvailable } from "@/lib/mock-mode";
import { withDbActor } from "@/server/db/client";

import { sessionCookieName } from "./auth-options";
import { ForbiddenError, UnauthenticatedError } from "./errors";
import { getGuestSession } from "./guest-session";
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

export type StaffOrAdminAuth = {
  role: "staff" | "admin";
  adminUserId: string;
  customerId: string;
  actor: { kind: "staff" | "admin"; adminUserId: string };
  /** Reported for later enforcement; not required yet. */
  twoFactorVerified: boolean;
};

/**
 * The signed-in session from the Auth.js cookie. Expiry is judged by the
 * database clock. These checks do not extend the session.
 */
async function currentSession(): Promise<SessionContext> {
  assertBackendServicesAvailable(process.env);
  const token = (await cookies()).get(sessionCookieName(env.APP_URL))?.value;
  if (token === undefined || !isGeneratedToken(token)) {
    throw new UnauthenticatedError();
  }
  const context = await withDbActor({ kind: "system" }, (tx) =>
    loadSessionContext(tx, hashToken(token)),
  );
  if (!context || context.session.expires <= context.now) {
    throw new UnauthenticatedError();
  }
  return context;
}

/**
 * A signed-in customer (staff and admins are customers too). The actor also
 * carries the hashed guest cookie, if any, so guest designs can be claimed.
 */
export async function requireCustomer(): Promise<CustomerAuth> {
  const { customer } = await currentSession();
  const guest = await getGuestSession();
  return {
    customerId: customer.id,
    actor: guest
      ? {
          kind: "customer",
          customerId: customer.id,
          guestSessionHash: guest.guestSessionHash,
        }
      : { kind: "customer", customerId: customer.id },
  };
}

/**
 * A signed-in staff member or admin. The role comes only from an enabled
 * admin_users row matching the customer's email.
 */
export async function requireStaffOrAdmin(): Promise<StaffOrAdminAuth> {
  const { customer, session, admin, now } = await currentSession();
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
    actor: { kind: admin.role, adminUserId: admin.id },
    twoFactorVerified: session.twoFactorVerifiedAt !== null,
  };
}

/** A signed-in admin; staff are refused. */
export async function requireAdmin(): Promise<StaffOrAdminAuth> {
  const auth = await requireStaffOrAdmin();
  if (auth.role !== "admin") throw new ForbiddenError();
  return auth;
}
