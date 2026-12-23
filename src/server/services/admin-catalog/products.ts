import "server-only";

import { and, asc, count, eq, isNull, min, sql } from "drizzle-orm";

import { ForbiddenError } from "@/server/auth/errors";
import type { StaffOrAdminAuth } from "@/server/auth/guards";
import { withDbActor, type DbTransaction } from "@/server/db/client";
import {
  categories,
  products,
  productSizes,
  productTemplates,
} from "@/server/db/schema";
import { createStorageService } from "@/server/storage/service";
import {
  auditAction,
  auditChanges,
  createAuditChanges,
  writeAudit,
} from "@/server/services/audit";
import type {
  AdminProductCreate,
  AdminProductDetail,
  AdminProductPatch,
  AdminProductsQuery,
  ProductSummary,
} from "@/server/validators/catalog";

import { AdminCatalogError } from "../admin-catalog-errors";
import { toAdminSize } from "./sizes";
import { toAdminTemplate } from "./templates";
import {
  activationProblems,
  assertFresh,
  bumpUpdatedAt,
  mapDbError,
} from "./shared";

type Auth = Pick<StaffOrAdminAuth, "role" | "adminUserId" | "actor">;
export type AdminProductChanges = Omit<AdminProductPatch, "expectedUpdatedAt">;

const PRODUCT_IMAGES_BUCKET = "product-images";

type ProductRow = typeof products.$inferSelect;
type CategoryRow = typeof categories.$inferSelect;

function imageUrl(key: string): string {
  return createStorageService().productImageUrl(PRODUCT_IMAGES_BUCKET, key);
}

function requireAdminRole(auth: Auth): void {
  if (auth.role !== "admin") throw new ForbiddenError();
}

function requireStaffOrAdminRole(auth: Auth): void {
  if (auth.role !== "admin" && auth.role !== "staff") {
    throw new ForbiddenError();
  }
}

const auditedFields = (row: ProductRow) => ({
  categoryId: row.categoryId,
  slug: row.slug,
  name: row.name,
  description: row.description,
  productType: row.productType,
  purchaseMode: row.purchaseMode,
  sortOrder: row.sortOrder,
  active: row.active,
  compareAtEnabled: row.compareAtEnabled,
  imageKeys: row.imageKeys,
});

async function loadDetail(
  tx: DbTransaction,
  id: string,
): Promise<AdminProductDetail> {
  const [row] = await tx
    .select({
      product: products,
      category: {
        id: categories.id,
        slug: categories.slug,
        name: categories.name,
      },
    })
    .from(products)
    .innerJoin(categories, eq(categories.id, products.categoryId))
    .where(eq(products.id, id));
  if (!row) throw new AdminCatalogError("not_found");
  const sizes = await tx
    .select()
    .from(productSizes)
    .where(eq(productSizes.productId, id))
    .orderBy(asc(productSizes.sortOrder), asc(productSizes.label));
  const templates = await tx
    .select()
    .from(productTemplates)
    .where(eq(productTemplates.productId, id))
    .orderBy(
      asc(productTemplates.sortOrder),
      asc(productTemplates.variantLabel),
    );
  const { product } = row;
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    description: product.description,
    productType: product.productType,
    purchaseMode: product.purchaseMode,
    category: row.category,
    sortOrder: product.sortOrder,
    active: product.active,
    compareAtEnabled: product.compareAtEnabled,
    imageKeys: product.imageKeys,
    images: product.imageKeys.map((key) => ({ key, url: imageUrl(key) })),
    sizes: sizes.map(toAdminSize),
    templates: templates.map(toAdminTemplate),
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
  };
}

/** AdminProductDetail inside the caller's transaction. */
export const loadAdminProductDetail = loadDetail;

/** Every product, archived ones included. Staff and admins may read. */
export async function listAdminProducts(
  auth: Auth,
  query: AdminProductsQuery,
): Promise<ProductSummary[]> {
  requireStaffOrAdminRole(auth);
  return withDbActor(auth.actor, async (tx) => {
    const sizeStats = tx
      .select({
        productId: productSizes.productId,
        activeSizeCount: count().as("active_size_count"),
        fromPrice: min(productSizes.priceUsdCents).as("from_price"),
      })
      .from(productSizes)
      .where(eq(productSizes.active, true))
      .groupBy(productSizes.productId)
      .as("size_stats");
    const filters = [
      query.category ? eq(categories.slug, query.category) : undefined,
      query.status === "active" ? eq(products.active, true) : undefined,
      query.status === "archived" ? eq(products.active, false) : undefined,
    ];
    const rows = await tx
      .select({
        product: products,
        category: {
          id: categories.id,
          slug: categories.slug,
          name: categories.name,
        },
        imageCount: sql<number>`cardinality(${products.imageKeys})`.mapWith(
          Number,
        ),
        activeSizeCount: sizeStats.activeSizeCount,
        fromPrice: sizeStats.fromPrice,
      })
      .from(products)
      .innerJoin(categories, eq(categories.id, products.categoryId))
      .leftJoin(sizeStats, eq(sizeStats.productId, products.id))
      .where(and(...filters))
      .orderBy(
        asc(categories.sortOrder),
        asc(products.sortOrder),
        asc(products.name),
      );
    return rows.map(({ product, category, ...stats }) => ({
      id: product.id,
      slug: product.slug,
      name: product.name,
      productType: product.productType,
      purchaseMode: product.purchaseMode,
      category,
      sortOrder: product.sortOrder,
      active: product.active,
      imageCount: stats.imageCount,
      activeSizeCount: stats.activeSizeCount ?? 0,
      fromPriceUsdCents:
        product.purchaseMode === "quote" ? null : (stats.fromPrice ?? null),
      currency: "USD" as const,
      compareAtEnabled: product.compareAtEnabled,
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
    }));
  });
}

/** One product with archived sizes and templates and raw storage keys. */
export async function getAdminProduct(
  auth: Auth,
  id: string,
): Promise<AdminProductDetail> {
  requireStaffOrAdminRole(auth);
  return withDbActor(auth.actor, (tx) => loadDetail(tx, id));
}

/** Creates an inactive product with no images, and audits the create. */
export async function createAdminProduct(
  auth: Auth,
  input: AdminProductCreate,
): Promise<AdminProductDetail> {
  requireAdminRole(auth);
  return withDbActor(auth.actor, async (tx) => {
    const [category] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.id, input.categoryId));
    if (!category) throw new AdminCatalogError("invalid_input");

    let created: ProductRow | undefined;
    try {
      // The column defaults to active, so inactive is always explicit.
      [created] = await tx
        .insert(products)
        .values({
          categoryId: input.categoryId,
          slug: input.slug,
          name: input.name,
          description: input.description,
          productType: input.productType,
          purchaseMode: input.purchaseMode ?? "buy",
          sortOrder: input.sortOrder ?? 0,
          active: false,
        })
        .returning();
    } catch (error) {
      throw mapDbError(error);
    }
    if (!created) throw new AdminCatalogError("not_found");

    await writeAudit(tx, auth, {
      action: "product.create",
      entity: "product",
      entityId: created.id,
      changes: createAuditChanges(auditedFields(created)),
    });
    return loadDetail(tx, created.id);
  });
}

/**
 * Edits, archives or restores one product. One transaction. Lock order is
 * always product row, then category row, so activation and category archiving
 * (which locks only the category) cannot race or deadlock.
 */
export async function updateAdminProduct(
  auth: Auth,
  id: string,
  changes: AdminProductChanges,
  expectedUpdatedAt: string,
): Promise<AdminProductDetail> {
  requireAdminRole(auth);
  return withDbActor(auth.actor, async (tx) => {
    const [before] = await tx
      .select()
      .from(products)
      .where(eq(products.id, id))
      .for("update");
    if (!before) throw new AdminCatalogError("not_found");
    assertFresh(before.updatedAt, expectedUpdatedAt);

    const beforeFields = auditedFields(before);
    const afterFields = { ...beforeFields, ...changes };
    const diff = auditChanges(beforeFields, afterFields);
    if (Object.keys(diff).length === 0) return loadDetail(tx, id);

    const attached = new Set(before.imageKeys);
    if (afterFields.imageKeys.some((key) => !attached.has(key))) {
      throw new AdminCatalogError("rule_violation");
    }

    const needsCategory =
      afterFields.active || afterFields.categoryId !== before.categoryId;
    let category: CategoryRow | undefined;
    if (needsCategory) {
      // A share lock conflicts with the category row lock an archive takes.
      [category] = await tx
        .select()
        .from(categories)
        .where(eq(categories.id, afterFields.categoryId))
        .for("share");
      if (!category) throw new AdminCatalogError("invalid_input");
    }

    if (afterFields.purchaseMode !== before.purchaseMode) {
      if ((await countActiveSizes(tx, id)) > 0) {
        throw new AdminCatalogError("rule_violation");
      }
    }
    // Switching compare-at on needs every active size to have a reference
    // price. The product row is already locked, so a size write either
    // waits for this transaction or is refused afterwards by the same rule.
    if (afterFields.compareAtEnabled && !before.compareAtEnabled) {
      if ((await countSizesWithoutCompareAt(tx, id)) > 0) {
        throw new AdminCatalogError("rule_violation");
      }
    }
    if (afterFields.active && category) {
      const activeSizes =
        afterFields.purchaseMode === "buy" ? await countActiveSizes(tx, id) : 0;
      const problems = activationProblems(
        {
          purchaseMode: afterFields.purchaseMode,
          imageCount: afterFields.imageKeys.length,
        },
        category,
        activeSizes,
      );
      if (problems.length > 0) throw new AdminCatalogError("rule_violation");
    }

    try {
      await tx
        .update(products)
        .set({ ...afterFields, updatedAt: bumpUpdatedAt(products.updatedAt) })
        .where(eq(products.id, id));
    } catch (error) {
      throw mapDbError(error);
    }

    await writeAudit(tx, auth, {
      action: auditAction("product", beforeFields, afterFields),
      entity: "product",
      entityId: id,
      changes: diff,
    });
    return loadDetail(tx, id);
  });
}

async function countActiveSizes(
  tx: DbTransaction,
  productId: string,
): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(productSizes)
    .where(
      and(eq(productSizes.productId, productId), eq(productSizes.active, true)),
    );
  return row?.total ?? 0;
}

/** Active sizes with no compare-at price; archived sizes never block the switch. */
async function countSizesWithoutCompareAt(
  tx: DbTransaction,
  productId: string,
): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(productSizes)
    .where(
      and(
        eq(productSizes.productId, productId),
        eq(productSizes.active, true),
        isNull(productSizes.compareAtPriceUsdCents),
      ),
    );
  return row?.total ?? 0;
}
