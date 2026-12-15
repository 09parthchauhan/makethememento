import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";

import { adminRole, adminUsers } from "./auth";
import { createdAt, id } from "./columns";
import { actorIs, currentAdminUserId, mmApp } from "./rls";

/**
 * Append-only record of staff and admin changes. Migration 0005 grants
 * INSERT on the data columns only (id and created_at always come from their
 * defaults) and adds a trigger that refuses UPDATE and DELETE for everyone,
 * the table owner included. Insert through insertAdminAuditEntry().
 */
export const adminAuditLog = pgTable(
  "admin_audit_log",
  {
    id: id(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "restrict" }),
    actorRole: adminRole("actor_role").notNull(),
    // Text with a format check rather than an enum, so later phases can add
    // actions without ALTER TYPE; the allowed list lives in a Zod enum.
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    changes: jsonb("changes").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "admin_audit_log_action_check",
      sql`${t.action} ~ '^[a-z_]+\\.[a-z_]+$'`,
    ),
    check(
      "admin_audit_log_entity_type_check",
      sql`${t.entityType} ~ '^[a-z_]+$'`,
    ),
    check(
      "admin_audit_log_changes_check",
      sql`jsonb_typeof(${t.changes}) = 'object' and pg_column_size(${t.changes}) <= 16384`,
    ),
    index("admin_audit_log_created_at_idx").on(t.createdAt.desc()),
    index("admin_audit_log_entity_idx").on(t.entityType, t.entityId),
    index("admin_audit_log_admin_user_id_idx").on(t.adminUserId),
    pgPolicy("admin_audit_log_admin_select", {
      for: "select",
      to: mmApp,
      using: actorIs("admin"),
    }),
    // Staff may write entries under their own id but never read the log.
    pgPolicy("admin_audit_log_insert", {
      for: "insert",
      to: mmApp,
      withCheck: sql`${t.adminUserId} = ${currentAdminUserId} and ((${actorIs("admin")} and ${t.actorRole} = 'admin') or (${actorIs("staff")} and ${t.actorRole} = 'staff'))`,
    }),
  ],
);
