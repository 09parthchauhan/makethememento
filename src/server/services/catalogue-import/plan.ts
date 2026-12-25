import type {
  AdminProductCreate,
  AdminSizeCreate,
} from "@/server/validators/catalog";

import type { ImportIssue } from "./parse";
import type { ImportProduct } from "./validate";

export type ExistingSize = {
  id: string;
  label: string;
  widthIn: number;
  heightIn: number;
  priceUsdCents: number;
  compareAtPriceUsdCents: number | null;
  attributes: Record<string, string>;
  sortOrder: number;
  active: boolean;
  updatedAt: string;
};

export type ExistingProduct = {
  id: string;
  purchaseMode: "buy" | "quote";
  sizes: ExistingSize[];
};

/** What the database holds today, for the products in the CSV. */
export type CatalogueState = {
  categories: Map<string, string>;
  products: Map<string, ExistingProduct>;
};

export type SizeChanges = Partial<
  Pick<
    AdminSizeCreate,
    | "widthIn"
    | "heightIn"
    | "priceUsdCents"
    | "compareAtPriceUsdCents"
    | "sortOrder"
    | "attributes"
  >
>;

export type SizePlan = {
  rowNumber: number;
  label: string;
  action: "create" | "update" | "unchanged";
  create: AdminSizeCreate;
  sizeId?: string;
  expectedUpdatedAt?: string;
  changes?: SizeChanges;
};

export type ProductPlan = {
  slug: string;
  name: string;
  firstRow: number;
  purchaseMode: "buy" | "quote";
  /** Null when the product already exists. */
  create: AdminProductCreate | null;
  productId: string | null;
  sizes: SizePlan[];
};

export type PlanTotals = {
  productsToCreate: number;
  productsExisting: number;
  sizesToCreate: number;
  sizesToUpdate: number;
  sizesUnchanged: number;
};

export type Plan = {
  products: ProductPlan[];
  issues: ImportIssue[];
  totals: PlanTotals;
};

// Used only for the offline dry run, which never reaches a database.
const OFFLINE_CATEGORY_ID = "00000000-0000-4000-8000-000000000000";

function sameAttributes(
  a: Record<string, string>,
  b: Record<string, unknown>,
): boolean {
  const left = Object.entries(a).sort(([x], [y]) => (x < y ? -1 : 1));
  const right = Object.entries(b).sort(([x], [y]) => (x < y ? -1 : 1));
  return (
    left.length === right.length &&
    left.every(
      ([key, value], index) =>
        key === right[index]?.[0] && value === right[index]?.[1],
    )
  );
}

function diffSize(
  existing: ExistingSize,
  wanted: AdminSizeCreate,
): SizeChanges {
  const changes: SizeChanges = {};
  if (existing.priceUsdCents !== wanted.priceUsdCents) {
    changes.priceUsdCents = wanted.priceUsdCents;
  }
  const compareAt = wanted.compareAtPriceUsdCents ?? null;
  if (existing.compareAtPriceUsdCents !== compareAt) {
    changes.compareAtPriceUsdCents = compareAt;
  }
  if (existing.widthIn !== wanted.widthIn) changes.widthIn = wanted.widthIn;
  if (existing.heightIn !== wanted.heightIn) changes.heightIn = wanted.heightIn;
  if (existing.sortOrder !== (wanted.sortOrder ?? 0)) {
    changes.sortOrder = wanted.sortOrder ?? 0;
  }
  if (!sameAttributes(existing.attributes, wanted.attributes ?? {})) {
    changes.attributes = wanted.attributes ?? {};
  }
  return changes;
}

/**
 * Pure: decides what each product and size needs. With `state` null (the
 * offline dry run) nothing is known to exist, so everything is a create.
 * Existing products are never edited. Existing sizes are matched by label and
 * only updated while active; sizes absent from the CSV and archived sizes are
 * never touched.
 */
export function buildPlan(
  products: ImportProduct[],
  state: CatalogueState | null,
): Plan {
  const issues: ImportIssue[] = [];
  const planned: ProductPlan[] = products.map((product) => {
    const categoryId = state
      ? state.categories.get(product.categorySlug)
      : OFFLINE_CATEGORY_ID;
    if (!categoryId) {
      issues.push({
        row: product.firstRow,
        message: "category_slug does not exist in the database.",
      });
    }
    const existing = state?.products.get(product.slug);
    if (existing && existing.purchaseMode !== product.purchaseMode) {
      issues.push({
        row: product.firstRow,
        message: "purchase_mode differs from the existing product.",
      });
    }

    const sizes: SizePlan[] = product.sizes.map((size) => {
      const base = {
        rowNumber: size.rowNumber,
        label: size.create.label,
        create: size.create,
      };
      const found = existing?.sizes.find((s) => s.label === size.create.label);
      if (!found) return { ...base, action: "create" };
      if (!found.active) return { ...base, action: "unchanged" };
      const changes = diffSize(found, size.create);
      if (Object.keys(changes).length === 0) {
        return { ...base, action: "unchanged" };
      }
      return {
        ...base,
        action: "update",
        sizeId: found.id,
        expectedUpdatedAt: found.updatedAt,
        changes,
      };
    });

    return {
      slug: product.slug,
      name: product.name,
      firstRow: product.firstRow,
      purchaseMode: product.purchaseMode,
      create: existing
        ? null
        : { ...product.create, categoryId: categoryId ?? OFFLINE_CATEGORY_ID },
      productId: existing?.id ?? null,
      sizes,
    };
  });

  const count = (action: SizePlan["action"]) =>
    planned.reduce(
      (sum, p) => sum + p.sizes.filter((s) => s.action === action).length,
      0,
    );
  return {
    products: planned,
    issues,
    totals: {
      productsToCreate: planned.filter((p) => p.create !== null).length,
      productsExisting: planned.filter((p) => p.create === null).length,
      sizesToCreate: count("create"),
      sizesToUpdate: count("update"),
      sizesUnchanged: count("unchanged"),
    },
  };
}

/** Per-product and total counts for the operator. Contains no prices or personal data. */
export function formatPlanSummary(plan: Plan): string {
  const lines = plan.products.map((product) => {
    const count = (action: SizePlan["action"]) =>
      product.sizes.filter((s) => s.action === action).length;
    const kind = product.create ? "new" : "existing";
    return `  ${product.slug} (${kind}, ${product.purchaseMode}): sizes create ${count("create")}, update ${count("update")}, unchanged ${count("unchanged")}`;
  });
  const t = plan.totals;
  return [
    ...lines,
    `Products: create ${t.productsToCreate}, existing ${t.productsExisting}`,
    `Sizes: create ${t.sizesToCreate}, update ${t.sizesToUpdate}, unchanged ${t.sizesUnchanged}`,
  ].join("\n");
}
