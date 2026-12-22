import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { ForbiddenError } from "@/server/auth/errors";
import type { StaffOrAdminAuth } from "@/server/auth/guards";
import { withDbActor } from "@/server/db/client";
import { categories, products } from "@/server/db/schema";
import { auditAction, auditChanges, writeAudit } from "@/server/services/audit";
import type {
  AdminCategory,
  AdminCategoryPatch,
} from "@/server/validators/catalog";

import { AdminCatalogError } from "../admin-catalog-errors";
import { assertFresh, bumpUpdatedAt, mapDbError } from "./shared";

type Auth = Pick<StaffOrAdminAuth, "role" | "adminUserId" | "actor">;
export type AdminCategoryChanges = Omit<
  AdminCategoryPatch,
  "expectedUpdatedAt"
>;

type CategoryRow = typeof categories.$inferSelect;

function toAdminCategory(row: CategoryRow): AdminCategory {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    sortOrder: row.sortOrder,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Every category, archived ones included. Staff and admins may read. */
export async function listAdminCategories(
  auth: Auth,
): Promise<AdminCategory[]> {
  if (auth.role !== "admin" && auth.role !== "staff") {
    throw new ForbiddenError();
  }
  const rows = await withDbActor(auth.actor, (tx) =>
    tx
      .select()
      .from(categories)
      .orderBy(asc(categories.sortOrder), asc(categories.name)),
  );
  return rows.map(toAdminCategory);
}

const auditedFields = (row: {
  name: string;
  description: string;
  sortOrder: number;
  active: boolean;
}) => ({
  name: row.name,
  description: row.description,
  sortOrder: row.sortOrder,
  active: row.active,
});

/**
 * Edits or archives one category (slug is immutable). One transaction: lock
 * the row, check freshness and the archive rule, update, write the audit row.
 */
export async function updateAdminCategory(
  auth: Auth,
  id: string,
  changes: AdminCategoryChanges,
  expectedUpdatedAt: string,
): Promise<AdminCategory> {
  if (auth.role !== "admin") throw new ForbiddenError();
  return withDbActor(auth.actor, async (tx) => {
    const [before] = await tx
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .for("update");
    if (!before) throw new AdminCatalogError("not_found");
    assertFresh(before.updatedAt, expectedUpdatedAt);

    const beforeFields = auditedFields(before);
    const afterFields = { ...beforeFields, ...changes };
    const diff = auditChanges(beforeFields, afterFields);
    if (Object.keys(diff).length === 0) return toAdminCategory(before);

    if (beforeFields.active && !afterFields.active) {
      const [activeProduct] = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.categoryId, id), eq(products.active, true)))
        .limit(1);
      if (activeProduct) throw new AdminCatalogError("rule_violation");
    }

    let updated: CategoryRow | undefined;
    try {
      [updated] = await tx
        .update(categories)
        .set({ ...afterFields, updatedAt: bumpUpdatedAt(categories.updatedAt) })
        .where(eq(categories.id, id))
        .returning();
    } catch (error) {
      throw mapDbError(error);
    }
    if (!updated) throw new AdminCatalogError("not_found");

    await writeAudit(tx, auth, {
      action: auditAction("category", beforeFields, afterFields),
      entity: "category",
      entityId: id,
      changes: diff,
    });
    return toAdminCategory(updated);
  });
}
