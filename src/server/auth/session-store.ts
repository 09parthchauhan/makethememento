import { and, eq, isNull, sql, type SQL, type SQLWrapper } from "drizzle-orm";

import type { DbTransaction } from "@/server/db/client";
import { adminUsers, customers, sessions } from "@/server/db/schema";

/** Staff and admin sessions end at most this long after sign-in. */
export const PRIVILEGED_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

/**
 * An admin_users row gives a customer its role when the emails match
 * (ignoring case), the row is not disabled, and any linked customer_id is
 * this customer. The system actor may read but not write admin_users, so the
 * email match is what ties an admin to their Auth.js customer row.
 */
const activeAdminMatch = sql`lower(${adminUsers.email}) = lower(${customers.email})
  and ${adminUsers.disabledAt} is null
  and (${adminUsers.customerId} is null or ${adminUsers.customerId} = ${customers.id})`;

/** True when the customer currently holds an active staff or admin role. */
export function isPrivilegedCustomer(customerId: SQLWrapper | string): SQL {
  return sql`exists (select 1 from ${customers} inner join ${adminUsers} on ${activeAdminMatch} where ${customers.id} = ${customerId})`;
}

/** `expires`, cut to `start` + 12 hours when the customer is staff or admin. */
export function cappedSessionExpiry(
  customerId: SQLWrapper | string,
  expires: Date,
  start: SQLWrapper,
): SQL {
  const requested = sql`${expires.toISOString()}::timestamptz`;
  return sql`case when ${isPrivilegedCustomer(customerId)}
    then least(${requested}, ${start} + ${PRIVILEGED_SESSION_MAX_AGE_SECONDS} * interval '1 second')
    else ${requested} end`;
}

export type SessionContext = {
  customer: {
    id: string;
    email: string;
    name: string | null;
    emailVerified: Date | null;
  };
  session: {
    expires: Date;
    createdAt: Date;
    twoFactorVerifiedAt: Date | null;
  };
  admin: {
    id: string;
    role: (typeof adminUsers.role.enumValues)[number];
    updatedAt: Date;
    twoFactorEnabledAt: Date | null;
  } | null;
  /** Database time, so expiry checks never depend on the server clock. */
  now: Date;
};

/**
 * True while the session has not expired, by database time. Every consumer
 * of a looked-up session shares this rule so an expired cookie is never
 * treated as a signed-in customer.
 */
export function isSessionLive(context: {
  session: { expires: Date };
  now: Date;
}): boolean {
  return context.session.expires > context.now;
}

/**
 * Loads a session by token hash with its customer and any active admin role,
 * in one query. Expired sessions are returned (callers decide); sessions of
 * deleted customers are not. Must run as the system actor.
 */
export async function loadSessionContext(
  tx: DbTransaction,
  tokenHash: string,
): Promise<SessionContext | null> {
  const [row] = await tx
    .select({
      customerId: customers.id,
      email: customers.email,
      name: customers.name,
      emailVerified: customers.emailVerified,
      expires: sessions.expires,
      createdAt: sessions.createdAt,
      twoFactorVerifiedAt: sessions.twoFactorVerifiedAt,
      adminId: adminUsers.id,
      adminRole: adminUsers.role,
      adminUpdatedAt: adminUsers.updatedAt,
      adminTwoFactorEnabledAt: adminUsers.twoFactorEnabledAt,
      now: sql`now()`.mapWith(sessions.createdAt),
    })
    .from(sessions)
    .innerJoin(customers, eq(customers.id, sessions.userId))
    .leftJoin(adminUsers, activeAdminMatch)
    .where(
      and(
        eq(sessions.sessionTokenHash, tokenHash),
        isNull(customers.deletedAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    customer: {
      id: row.customerId,
      email: row.email,
      name: row.name,
      emailVerified: row.emailVerified,
    },
    session: {
      expires: row.expires,
      createdAt: row.createdAt,
      twoFactorVerifiedAt: row.twoFactorVerifiedAt,
    },
    admin:
      row.adminId && row.adminRole && row.adminUpdatedAt
        ? {
            id: row.adminId,
            role: row.adminRole,
            updatedAt: row.adminUpdatedAt,
            twoFactorEnabledAt: row.adminTwoFactorEnabledAt ?? null,
          }
        : null,
    now: row.now,
  };
}

/**
 * Sign-in facts for an email: whether any admin_users row (enabled or not)
 * uses it, and whether a customer with it was deleted. Must run as the
 * system actor.
 */
export async function loadSignInFlags(
  tx: DbTransaction,
  email: string,
): Promise<{ adminEmail: boolean; deletedCustomer: boolean }> {
  const [row] = await tx
    .select({
      adminEmail: sql<boolean>`exists (select 1 from ${adminUsers} where lower(${adminUsers.email}) = lower(${email}))`,
      deletedCustomer: sql<boolean>`exists (select 1 from ${customers} where lower(${customers.email}) = lower(${email}) and ${customers.deletedAt} is not null)`,
    })
    .from(sql`(select 1) as flags`);
  return {
    adminEmail: row?.adminEmail === true,
    deletedCustomer: row?.deletedCustomer === true,
  };
}
