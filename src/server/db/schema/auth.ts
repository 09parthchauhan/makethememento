import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { createdAt, id, sha256Hex, updatedAt } from "./columns";
import { actorIs, currentAdminUserId, currentCustomerId, mmApp } from "./rls";

export const adminRole = pgEnum("admin_role", ["admin", "staff"]);

/** Customers are also the Auth.js user table. */
export const customers = pgTable(
  "customers",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name"),
    phone: text("phone"),
    emailVerified: timestamp("email_verified", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("customers_email_lower_key").on(sql`lower(${t.email})`),
    pgPolicy("customers_owner_select", {
      for: "select",
      to: mmApp,
      using: sql`${actorIs("customer")} and ${t.id} = ${currentCustomerId}`,
    }),
    pgPolicy("customers_staff_select", {
      for: "select",
      to: mmApp,
      using: actorIs("staff", "admin"),
    }),
    pgPolicy("customers_system_all", {
      for: "all",
      to: mmApp,
      using: actorIs("system"),
      withCheck: actorIs("system"),
    }),
  ],
);

const systemOnly = (name: string) =>
  pgPolicy(name, {
    for: "all",
    to: mmApp,
    using: actorIs("system"),
    withCheck: actorIs("system"),
  });

/** Auth.js accounts. OAuth tokens stay empty: no Google API access is needed. */
export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refreshToken: text("refresh_token"),
    accessToken: text("access_token"),
    expiresAt: integer("expires_at"),
    tokenType: text("token_type"),
    scope: text("scope"),
    idToken: text("id_token"),
    sessionState: text("session_state"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("accounts_provider_account_key").on(t.provider, t.providerAccountId),
    index("accounts_user_id_idx").on(t.userId),
    systemOnly("accounts_system_all"),
  ],
);

/** Auth.js database sessions. Only a hash of the session token is stored. */
export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    sessionTokenHash: text("session_token_hash").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    expires: timestamp("expires", { withTimezone: true }).notNull(),
    twoFactorVerifiedAt: timestamp("two_factor_verified_at", {
      withTimezone: true,
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("sessions_token_hash_check", sha256Hex(t.sessionTokenHash)),
    index("sessions_user_id_idx").on(t.userId),
    systemOnly("sessions_system_all"),
  ],
);

/** Auth.js email-link tokens; Auth.js stores the token already hashed. */
export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.identifier, t.token] }),
    systemOnly("verification_tokens_system_all"),
  ],
);

/**
 * Staff and admins. Login is Google only; TOTP secrets and replay state are
 * managed exclusively through narrow SECURITY DEFINER system-actor functions
 * in migration 0008_admin_mfa.sql.
 */
export const adminUsers = pgTable(
  "admin_users",
  {
    id: id(),
    email: text("email").notNull(),
    role: adminRole("role").notNull(),
    customerId: uuid("customer_id")
      .unique()
      .references(() => customers.id, { onDelete: "restrict" }),
    twoFactorSecretEncrypted: text("two_factor_secret_encrypted"),
    twoFactorPendingSecretEncrypted: text(
      "two_factor_pending_secret_encrypted",
    ),
    twoFactorPendingExpiresAt: timestamp("two_factor_pending_expires_at", {
      withTimezone: true,
    }),
    twoFactorEnabledAt: timestamp("two_factor_enabled_at", {
      withTimezone: true,
    }),
    twoFactorLastStep: bigint("two_factor_last_step", { mode: "number" }),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("admin_users_email_lower_key").on(sql`lower(${t.email})`),
    check(
      "admin_users_two_factor_last_step_check",
      sql`${t.twoFactorLastStep} is null or ${t.twoFactorLastStep} >= 0`,
    ),
    check(
      "admin_users_two_factor_pending_pair_check",
      sql`(${t.twoFactorPendingSecretEncrypted} is null) = (${t.twoFactorPendingExpiresAt} is null)`,
    ),
    pgPolicy("admin_users_self_select", {
      for: "select",
      to: mmApp,
      using: sql`${actorIs("staff")} and ${t.id} = ${currentAdminUserId}`,
    }),
    pgPolicy("admin_users_system_select", {
      for: "select",
      to: mmApp,
      using: actorIs("system"),
    }),
    pgPolicy("admin_users_admin_all", {
      for: "all",
      to: mmApp,
      using: actorIs("admin"),
      withCheck: actorIs("admin"),
    }),
  ],
);

/**
 * Single-use HMAC-SHA256 hashed MFA recovery codes. Zero direct mm_app grants;
 * all access goes through SECURITY DEFINER system-actor functions.
 */
export const adminTwoFactorRecoveryCodes = pgTable(
  "admin_two_factor_recovery_codes",
  {
    id: id(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("admin_two_factor_recovery_codes_user_hash_key").on(
      t.adminUserId,
      t.codeHash,
    ),
    index("admin_two_factor_recovery_codes_admin_user_id_idx").on(
      t.adminUserId,
    ),
    check("admin_two_factor_recovery_codes_hash_check", sha256Hex(t.codeHash)),
    // Direct mm_app access is revoked; this explicit deny policy ensures
    // RLS stays fail-closed even if privileges are inspected or altered.
    pgPolicy("admin_two_factor_recovery_codes_deny_direct", {
      for: "all",
      to: mmApp,
      using: sql`false`,
      withCheck: sql`false`,
    }),
  ],
);

export const addresses = pgTable(
  "addresses",
  {
    id: id(),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "restrict",
    }),
    name: text("name").notNull(),
    line1: text("line1").notNull(),
    line2: text("line2"),
    city: text("city").notNull(),
    state: text("state").notNull(),
    postalCode: text("postal_code").notNull(),
    country: text("country").notNull().default("US"),
    phone: text("phone"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("addresses_customer_id_idx").on(t.customerId),
    pgPolicy("addresses_owner_all", {
      for: "all",
      to: mmApp,
      using: sql`${actorIs("customer")} and ${t.customerId} = ${currentCustomerId}`,
      withCheck: sql`${actorIs("customer")} and ${t.customerId} = ${currentCustomerId}`,
    }),
    pgPolicy("addresses_staff_select", {
      for: "select",
      to: mmApp,
      using: actorIs("staff", "admin"),
    }),
    pgPolicy("addresses_system_all", {
      for: "all",
      to: mmApp,
      using: actorIs("system"),
      withCheck: actorIs("system"),
    }),
  ],
);
