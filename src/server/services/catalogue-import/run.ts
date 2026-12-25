import "server-only";

import { eq } from "drizzle-orm";

import { withDbActor } from "@/server/db/client";
import { adminUsers } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit";
import { listAdminCategories } from "@/server/services/admin-catalog/categories";
import {
  createAdminProduct,
  getAdminProduct,
  listAdminProducts,
} from "@/server/services/admin-catalog/products";
import {
  createAdminSize,
  updateAdminSize,
} from "@/server/services/admin-catalog/sizes";
import { adminProductsQuerySchema } from "@/server/validators/catalog";
import { z } from "zod";

import type { ImportServices } from "./apply";
import type { ImportIssue } from "./parse";
import {
  buildPlan,
  type CatalogueState,
  type ExistingProduct,
  type Plan,
} from "./plan";
import { loadCatalogue } from "./validate";

type ImportAuth = Parameters<typeof createAdminProduct>[0];

/** The configured import actor is not an enabled admin. */
export class ImportAdminError extends Error {
  constructor() {
    super(
      "IMPORT_ADMIN_USER_ID must name an enabled admin_users row with role admin.",
    );
    this.name = "ImportAdminError";
  }
}

/** The CSV or the plan has problems; nothing was written. */
export class ImportValidationError extends Error {
  readonly issues: ImportIssue[];

  constructor(issues: ImportIssue[]) {
    super("The catalogue file cannot be imported; nothing was written.");
    this.name = "ImportValidationError";
    this.issues = issues;
  }
}

/**
 * The audit actor. Staff and system are refused: the admin services need the
 * admin role, and the audit rows must carry a real, enabled admin's id.
 */
export async function resolveImportAuth(
  adminUserId: string,
): Promise<ImportAuth> {
  if (!z.uuid().safeParse(adminUserId).success) throw new ImportAdminError();
  const [row] = await withDbActor({ kind: "system" }, (tx) =>
    tx
      .select({ role: adminUsers.role, disabledAt: adminUsers.disabledAt })
      .from(adminUsers)
      .where(eq(adminUsers.id, adminUserId)),
  );
  if (!row || row.role !== "admin" || row.disabledAt !== null) {
    throw new ImportAdminError();
  }
  return {
    role: "admin",
    adminUserId,
    actor: { kind: "admin", adminUserId },
  };
}

/** Reads the categories and the CSV's products (with archived sizes) through the admin read services. */
export async function loadCatalogueState(
  auth: ImportAuth,
  slugs: ReadonlySet<string>,
): Promise<CatalogueState> {
  const categories = new Map(
    (await listAdminCategories(auth)).map((c) => [c.slug, c.id] as const),
  );
  const summaries = await listAdminProducts(
    auth,
    adminProductsQuerySchema.parse({}),
  );
  const existing = new Map<string, ExistingProduct>();
  for (const summary of summaries) {
    if (!slugs.has(summary.slug)) continue;
    const detail = await getAdminProduct(auth, summary.id);
    existing.set(summary.slug, {
      id: detail.id,
      purchaseMode: detail.purchaseMode,
      sizes: detail.sizes.map((size) => ({
        id: size.id,
        label: size.label,
        widthIn: size.widthIn,
        heightIn: size.heightIn,
        priceUsdCents: size.priceUsdCents,
        compareAtPriceUsdCents: size.compareAtPriceUsdCents ?? null,
        attributes: size.attributes,
        sortOrder: size.sortOrder,
        active: size.active,
        updatedAt: size.updatedAt,
      })),
    });
  }
  return { categories, products: existing };
}

export function createImportServices(auth: ImportAuth): ImportServices {
  return {
    createProduct: (input) => createAdminProduct(auth, input),
    createSize: (productId, input) => createAdminSize(auth, productId, input),
    updateSize: (productId, sizeId, changes, expectedUpdatedAt) =>
      updateAdminSize(auth, productId, sizeId, changes, expectedUpdatedAt),
    // The services write ordinary product.create/size.* rows; this extra row
    // marks the product as touched by the import.
    recordImport: async (productId, summary) => {
      await withDbActor(auth.actor, (tx) =>
        writeAudit(tx, auth, {
          action: "product.catalogue_import",
          entity: "product",
          entityId: productId,
          changes: { source: "catalogue_import", ...summary },
        }),
      );
    },
  };
}

/**
 * Validates the file, checks the actor, reads the database and plans against
 * it. Throws ImportValidationError before anything is written when the file or
 * plan has issues (for example a category missing from the database).
 */
export async function prepareImport(
  csvText: string,
  adminUserId: string,
): Promise<{ plan: Plan; services: ImportServices }> {
  const { products, issues } = loadCatalogue(csvText);
  if (issues.length > 0) throw new ImportValidationError(issues);
  const auth = await resolveImportAuth(adminUserId);
  const state = await loadCatalogueState(
    auth,
    new Set(products.map((p) => p.slug)),
  );
  const plan = buildPlan(products, state);
  if (plan.issues.length > 0) throw new ImportValidationError(plan.issues);
  return { plan, services: createImportServices(auth) };
}

/** Ends the shared connection pool so the script can exit. */
export async function closeImportConnection(): Promise<void> {
  const cache = globalThis as typeof globalThis & {
    __mmDatabase?: { $client: { end(): Promise<void> } };
  };
  await cache.__mmDatabase?.$client.end();
}
