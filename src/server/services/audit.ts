import "server-only";

import type { StaffOrAdminAuth } from "@/server/auth/guards";
import { insertAdminAuditEntry, type SqlExecutor } from "@/server/db/insert";
import {
  auditActionSchema,
  type AuditAction,
  type AuditEntity,
} from "@/server/validators/catalog";

export type FieldChange = { from: unknown; to: unknown };
export type AuditChanges = Record<string, FieldChange>;

/** Deep equality for the values a catalogue row holds: scalars, arrays and jsonb. */
function isEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => isEqual(item, b[index]))
    );
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => key in right && isEqual(left[key], right[key]))
  );
}

/**
 * The changed fields of an update as { field: { from, to } }. Only fields
 * present in `after` are compared, so callers pass the audited fields only
 * (never updatedAt). Array order matters: reordering imageKeys is a change.
 */
export function auditChanges(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): AuditChanges {
  const changes: AuditChanges = {};
  for (const [field, to] of Object.entries(after)) {
    const from = before[field];
    if (!isEqual(from, to)) changes[field] = { from, to };
  }
  return changes;
}

/** A create is recorded as { after: { ...the created fields } }. */
export function createAuditChanges(after: Record<string, unknown>) {
  return { after };
}

/**
 * The audit action for an update: archive and restore follow `active`, a
 * product whose only change is imageKeys is images_update, anything else is
 * update.
 */
export function auditAction(
  entity: AuditEntity,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): AuditAction {
  if (before.active === true && after.active === false) {
    return `${entity}.archive`;
  }
  if (before.active === false && after.active === true) {
    return `${entity}.restore`;
  }
  const fields = Object.keys(auditChanges(before, after));
  if (
    entity === "product" &&
    fields.length === 1 &&
    fields[0] === "imageKeys"
  ) {
    return "product.images_update";
  }
  return `${entity}.update`;
}

export type WriteAuditInput = {
  action: AuditAction;
  entity: AuditEntity;
  entityId: string | null;
  changes: Record<string, unknown>;
};

/**
 * Writes one audit row in the caller's transaction, so the change and its
 * audit entry commit or roll back together. Empty changes write nothing.
 * Returns whether a row was written.
 */
export async function writeAudit(
  tx: SqlExecutor,
  auth: Pick<StaffOrAdminAuth, "adminUserId" | "role">,
  input: WriteAuditInput,
): Promise<boolean> {
  if (Object.keys(input.changes).length === 0) return false;
  const action = auditActionSchema.parse(input.action);
  await insertAdminAuditEntry(tx, {
    adminUserId: auth.adminUserId,
    actorRole: auth.role,
    action,
    entityType: input.entity,
    entityId: input.entityId,
    changes: input.changes,
  });
  return true;
}
