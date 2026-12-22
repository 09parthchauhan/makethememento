import "server-only";

import { and, count, eq, ne } from "drizzle-orm";

import { ForbiddenError } from "@/server/auth/errors";
import type { StaffOrAdminAuth } from "@/server/auth/guards";
import { withDbActor } from "@/server/db/client";
import { products, productSizes } from "@/server/db/schema";
import {
  auditAction,
  auditChanges,
  createAuditChanges,
  writeAudit,
} from "@/server/services/audit";
import type {
  AdminSize,
  AdminSizeCreate,
  AdminSizePatch,
} from "@/server/validators/catalog";

import { AdminCatalogError } from "../admin-catalog-errors";
import { assertFresh, bumpUpdatedAt, mapDbError } from "./shared";

type Auth = Pick<StaffOrAdminAuth, "role" | "adminUserId" | "actor">;
export type AdminSizeChanges = Omit<AdminSizePatch, "expectedUpdatedAt">;

type SizeRow = typeof productSizes.$inferSelect;

export function toAdminSize(row: SizeRow): AdminSize {
  return {
    id: row.id,
    label: row.label,
    widthIn: row.widthIn,
    heightIn: row.heightIn,
    priceUsdCents: row.priceUsdCents,
    currency: "USD", // product_sizes_currency_check
    attributes: row.attributes,
    sortOrder: row.sortOrder,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const auditedFields = (row: SizeRow) => ({
  label: row.label,
  widthIn: row.widthIn,
  heightIn: row.heightIn,
  priceUsdCents: row.priceUsdCents,
  attributes: row.attributes,
  sortOrder: row.sortOrder,
  active: row.active,
});

/**
 * Creates a size for a buy product. The parent product row is locked first
 * (the same order as product writes), so a concurrent switch to quote waits.
 */
export async function createAdminSize(
  auth: Auth,
  productId: string,
  input: AdminSizeCreate,
): Promise<AdminSize> {
  if (auth.role !== "admin") throw new ForbiddenError();
  return withDbActor(auth.actor, async (tx) => {
    const [product] = await tx
      .select({ purchaseMode: products.purchaseMode })
      .from(products)
      .where(eq(products.id, productId))
      .for("update");
    if (!product) throw new AdminCatalogError("not_found");
    if (product.purchaseMode === "quote") {
      throw new AdminCatalogError("rule_violation");
    }

    let created: SizeRow | undefined;
    try {
      [created] = await tx
        .insert(productSizes)
        .values({
          productId,
          label: input.label,
          widthIn: input.widthIn,
          heightIn: input.heightIn,
          priceUsdCents: input.priceUsdCents,
          attributes: input.attributes ?? {},
          sortOrder: input.sortOrder ?? 0,
          active: input.active ?? true,
        })
        .returning();
    } catch (error) {
      throw mapDbError(error);
    }
    if (!created) throw new AdminCatalogError("not_found");

    await writeAudit(tx, auth, {
      action: "size.create",
      entity: "size",
      entityId: created.id,
      changes: createAuditChanges(auditedFields(created)),
    });
    return toAdminSize(created);
  });
}

/**
 * Edits, archives or restores one size of the product in the URL. Lock order:
 * product row, then the size row. Archiving the last active size of an active
 * buy product, and restoring a size of a quote product, are refused.
 */
export async function updateAdminSize(
  auth: Auth,
  productId: string,
  sizeId: string,
  changes: AdminSizeChanges,
  expectedUpdatedAt: string,
): Promise<AdminSize> {
  if (auth.role !== "admin") throw new ForbiddenError();
  return withDbActor(auth.actor, async (tx) => {
    const [product] = await tx
      .select({ active: products.active, purchaseMode: products.purchaseMode })
      .from(products)
      .where(eq(products.id, productId))
      .for("update");
    if (!product) throw new AdminCatalogError("not_found");
    const [before] = await tx
      .select()
      .from(productSizes)
      .where(
        and(eq(productSizes.id, sizeId), eq(productSizes.productId, productId)),
      )
      .for("update");
    if (!before) throw new AdminCatalogError("not_found");
    assertFresh(before.updatedAt, expectedUpdatedAt);

    const beforeFields = auditedFields(before);
    const afterFields = { ...beforeFields, ...changes };
    const diff = auditChanges(beforeFields, afterFields);
    if (Object.keys(diff).length === 0) return toAdminSize(before);

    if (
      !before.active &&
      afterFields.active &&
      product.purchaseMode === "quote"
    ) {
      throw new AdminCatalogError("rule_violation");
    }
    if (
      before.active &&
      !afterFields.active &&
      product.active &&
      product.purchaseMode === "buy"
    ) {
      const [others] = await tx
        .select({ total: count() })
        .from(productSizes)
        .where(
          and(
            eq(productSizes.productId, productId),
            eq(productSizes.active, true),
            ne(productSizes.id, sizeId),
          ),
        );
      if ((others?.total ?? 0) < 1) {
        throw new AdminCatalogError("rule_violation");
      }
    }

    let updated: SizeRow | undefined;
    try {
      [updated] = await tx
        .update(productSizes)
        .set({
          ...afterFields,
          updatedAt: bumpUpdatedAt(productSizes.updatedAt),
        })
        .where(eq(productSizes.id, sizeId))
        .returning();
    } catch (error) {
      throw mapDbError(error);
    }
    if (!updated) throw new AdminCatalogError("not_found");

    await writeAudit(tx, auth, {
      action: auditAction("size", beforeFields, afterFields),
      entity: "size",
      entityId: sizeId,
      changes: diff,
    });
    return toAdminSize(updated);
  });
}
