import "server-only";

import { and, eq } from "drizzle-orm";

import { ForbiddenError } from "@/server/auth/errors";
import type { StaffOrAdminAuth } from "@/server/auth/guards";
import { withDbActor, type DbTransaction } from "@/server/db/client";
import { products, productSizes, productTemplates } from "@/server/db/schema";
import {
  auditAction,
  auditChanges,
  createAuditChanges,
  writeAudit,
} from "@/server/services/audit";
import { createStorageService } from "@/server/storage/service";
import type {
  AdminTemplate,
  AdminTemplateCreate,
  AdminTemplatePatch,
} from "@/server/validators/catalog";

import { AdminCatalogError } from "../admin-catalog-errors";
import { assertFresh, bumpUpdatedAt, mapDbError } from "./shared";

type Auth = Pick<StaffOrAdminAuth, "role" | "adminUserId" | "actor">;
export type AdminTemplateChanges = Omit<
  AdminTemplatePatch,
  "expectedUpdatedAt"
>;

const PRODUCT_IMAGES_BUCKET = "product-images";

type TemplateRow = typeof productTemplates.$inferSelect;

export function toAdminTemplate(row: TemplateRow): AdminTemplate {
  return {
    id: row.id,
    sizeId: row.productSizeId,
    variantLabel: row.variantLabel,
    templateImageKey: row.templateImageKey,
    templateImageUrl: createStorageService().productImageUrl(
      PRODUCT_IMAGES_BUCKET,
      row.templateImageKey,
    ),
    printArea: row.printArea as AdminTemplate["printArea"],
    bleedPx: row.bleedPx,
    // Nullable in the database; admin input always sets it.
    edgeMode: row.edgeMode as AdminTemplate["edgeMode"],
    thicknessMm: row.thicknessMm,
    material: row.material,
    sortOrder: row.sortOrder,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const auditedFields = (row: TemplateRow) => ({
  sizeId: row.productSizeId,
  variantLabel: row.variantLabel,
  templateImageKey: row.templateImageKey,
  printArea: row.printArea,
  bleedPx: row.bleedPx,
  edgeMode: row.edgeMode,
  thicknessMm: row.thicknessMm,
  material: row.material,
  sortOrder: row.sortOrder,
  active: row.active,
});

async function assertSizeBelongsToProduct(
  tx: DbTransaction,
  productId: string,
  sizeId: string | null | undefined,
): Promise<void> {
  if (sizeId === null || sizeId === undefined) return;
  const [size] = await tx
    .select({ id: productSizes.id })
    .from(productSizes)
    .where(
      and(eq(productSizes.id, sizeId), eq(productSizes.productId, productId)),
    );
  if (!size) throw new AdminCatalogError("invalid_input");
}

/** Creates a template for a buy product. Locks the parent product row first. */
export async function createAdminTemplate(
  auth: Auth,
  productId: string,
  input: AdminTemplateCreate,
): Promise<AdminTemplate> {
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
    await assertSizeBelongsToProduct(tx, productId, input.sizeId);

    let created: TemplateRow | undefined;
    try {
      [created] = await tx
        .insert(productTemplates)
        .values({
          productId,
          productSizeId: input.sizeId ?? null,
          variantLabel: input.variantLabel,
          templateImageKey: input.templateImageKey,
          printArea: input.printArea,
          bleedPx: input.bleedPx,
          edgeMode: input.edgeMode,
          thicknessMm: input.thicknessMm ?? null,
          material: input.material ?? null,
          sortOrder: input.sortOrder ?? 0,
        })
        .returning();
    } catch (error) {
      throw mapDbError(error);
    }
    if (!created) throw new AdminCatalogError("not_found");

    await writeAudit(tx, auth, {
      action: "template.create",
      entity: "template",
      entityId: created.id,
      changes: createAuditChanges(auditedFields(created)),
    });
    return toAdminTemplate(created);
  });
}

/**
 * Edits, archives or restores one template of the product in the URL. Lock
 * order: product row, then the template row.
 */
export async function updateAdminTemplate(
  auth: Auth,
  productId: string,
  templateId: string,
  changes: AdminTemplateChanges,
  expectedUpdatedAt: string,
): Promise<AdminTemplate> {
  if (auth.role !== "admin") throw new ForbiddenError();
  return withDbActor(auth.actor, async (tx) => {
    const [product] = await tx
      .select({ id: products.id })
      .from(products)
      .where(eq(products.id, productId))
      .for("update");
    if (!product) throw new AdminCatalogError("not_found");
    const [before] = await tx
      .select()
      .from(productTemplates)
      .where(
        and(
          eq(productTemplates.id, templateId),
          eq(productTemplates.productId, productId),
        ),
      )
      .for("update");
    if (!before) throw new AdminCatalogError("not_found");
    assertFresh(before.updatedAt, expectedUpdatedAt);

    const beforeFields = auditedFields(before);
    const afterFields = { ...beforeFields, ...changes };
    const diff = auditChanges(beforeFields, afterFields);
    if (Object.keys(diff).length === 0) return toAdminTemplate(before);

    if ("sizeId" in diff) {
      await assertSizeBelongsToProduct(tx, productId, afterFields.sizeId);
    }

    const { sizeId, ...columns } = afterFields;
    let updated: TemplateRow | undefined;
    try {
      [updated] = await tx
        .update(productTemplates)
        .set({
          ...columns,
          productSizeId: sizeId,
          updatedAt: bumpUpdatedAt(productTemplates.updatedAt),
        })
        .where(eq(productTemplates.id, templateId))
        .returning();
    } catch (error) {
      throw mapDbError(error);
    }
    if (!updated) throw new AdminCatalogError("not_found");

    await writeAudit(tx, auth, {
      action: auditAction("template", beforeFields, afterFields),
      entity: "template",
      entityId: templateId,
      changes: diff,
    });
    return toAdminTemplate(updated);
  });
}
