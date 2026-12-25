import type {
  AdminProductCreate,
  AdminSizeCreate,
} from "@/server/validators/catalog";

import type { Plan, SizeChanges } from "./plan";

/** The writes the import needs. Production wires these to the admin catalogue services. */
export type ImportServices = {
  createProduct(input: AdminProductCreate): Promise<{ id: string }>;
  createSize(productId: string, input: AdminSizeCreate): Promise<unknown>;
  updateSize(
    productId: string,
    sizeId: string,
    changes: SizeChanges,
    expectedUpdatedAt: string,
  ): Promise<unknown>;
  recordImport(
    productId: string,
    summary: {
      productCreated: boolean;
      sizesCreated: number;
      sizesUpdated: number;
    },
  ): Promise<void>;
};

export type ApplyCounts = {
  productsCreated: number;
  productsExisting: number;
  sizesCreated: number;
  sizesUpdated: number;
  sizesUnchanged: number;
};

/** The run stopped. Carries the product slug and row number only, never data or database text. */
export class ImportApplyError extends Error {
  readonly productSlug: string;
  readonly rowNumber: number;
  readonly counts: ApplyCounts;

  constructor(
    productSlug: string,
    rowNumber: number,
    counts: ApplyCounts,
    reason: string | null,
  ) {
    super(
      `Import stopped at product "${productSlug}", row ${rowNumber}${reason ? ` (${reason})` : ""}.`,
    );
    this.name = "ImportApplyError";
    this.productSlug = productSlug;
    this.rowNumber = rowNumber;
    this.counts = counts;
  }
}

/** Only the typed admin error codes are safe to show. */
function safeReason(error: unknown): string | null {
  if (
    error instanceof Error &&
    error.name === "AdminCatalogError" &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[a-z_]+$/.test(error.code)
  ) {
    return error.code;
  }
  return null;
}

/**
 * Applies a plan one product at a time, in CSV order. Each admin service call
 * is its own transaction, so a failure leaves the work done so far; the run
 * stops there, and a re-run (which plans from the database again) finishes it.
 */
export async function applyPlan(
  plan: Plan,
  services: ImportServices,
): Promise<ApplyCounts> {
  if (plan.issues.length > 0) {
    throw new Error("The plan has issues; nothing was written.");
  }
  const counts: ApplyCounts = {
    productsCreated: 0,
    productsExisting: 0,
    sizesCreated: 0,
    sizesUpdated: 0,
    sizesUnchanged: 0,
  };

  for (const product of plan.products) {
    let row = product.firstRow;
    try {
      let productId = product.productId;
      const productCreated = product.create !== null;
      if (product.create) {
        productId = (await services.createProduct(product.create)).id;
        counts.productsCreated += 1;
      } else {
        counts.productsExisting += 1;
      }
      if (productId === null) throw new Error("Missing product id.");

      let created = 0;
      let updated = 0;
      for (const size of product.sizes) {
        row = size.rowNumber;
        if (size.action === "create") {
          await services.createSize(productId, size.create);
          created += 1;
          counts.sizesCreated += 1;
        } else if (
          size.action === "update" &&
          size.sizeId &&
          size.expectedUpdatedAt &&
          size.changes
        ) {
          await services.updateSize(
            productId,
            size.sizeId,
            size.changes,
            size.expectedUpdatedAt,
          );
          updated += 1;
          counts.sizesUpdated += 1;
        } else {
          counts.sizesUnchanged += 1;
        }
      }
      row = product.firstRow;
      if (productCreated || created > 0 || updated > 0) {
        await services.recordImport(productId, {
          productCreated,
          sizesCreated: created,
          sizesUpdated: updated,
        });
      }
    } catch (error) {
      throw new ImportApplyError(product.slug, row, counts, safeReason(error));
    }
  }
  return counts;
}
