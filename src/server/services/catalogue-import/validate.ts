import {
  adminProductCreateSchema,
  adminSizeCreateSchema,
  CATEGORY_SLUGS,
  type AdminProductCreate,
  type AdminSizeCreate,
} from "@/server/validators/catalog";

import { parseCatalogueCsv, type ImportIssue, type ImportRow } from "./parse";

// Only used to run the admin product validator; the real id is looked up later.
const PLACEHOLDER_CATEGORY_ID = "00000000-0000-4000-8000-000000000000";

// The product description is optional (empty is allowed by the admin
// validator and the database), so the import leaves it empty. Real text is
// written later in the admin screens; see docs/catalogue-import.md.
const DESCRIPTION = "";

export type ImportSize = {
  rowNumber: number;
  create: AdminSizeCreate & { compareAtPriceUsdCents: number | null };
};

export type ImportProduct = {
  slug: string;
  name: string;
  categorySlug: string;
  productType: string;
  purchaseMode: "buy" | "quote";
  firstRow: number;
  create: Omit<AdminProductCreate, "categoryId">;
  sizes: ImportSize[];
};

const PRODUCT_COLUMNS: Record<string, string> = {
  slug: "product_slug",
  name: "product_name",
  description: "description",
  productType: "product_type_hint",
  purchaseMode: "purchase_mode",
  sortOrder: "sort_order",
  categoryId: "category_slug",
};
const SIZE_COLUMNS: Record<string, string> = {
  label: "size_label",
  widthIn: "width_in",
  heightIn: "height_in",
  priceUsdCents: "price_cents",
  compareAtPriceUsdCents: "compare_at_price_cents",
  sortOrder: "sort_order",
  attributes: "attributes_json",
  active: "active",
};

function columnsOf(
  issues: { path: PropertyKey[] }[],
  names: Record<string, string>,
): string {
  const columns = new Set(
    issues.map((issue) => names[String(issue.path[0])] ?? "row"),
  );
  return [...columns].join(", ");
}

/** Validates parsed rows with the admin API's own Zod schemas and groups them into products. */
export function validateRows(rows: ImportRow[]): {
  products: ImportProduct[];
  issues: ImportIssue[];
} {
  const issues: ImportIssue[] = [];
  const grouped = new Map<string, ImportRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.productSlug);
    if (list) list.push(row);
    else grouped.set(row.productSlug, [row]);
  }

  const products: ImportProduct[] = [];
  for (const [slug, group] of grouped) {
    const first = group[0];
    if (!first) continue;
    const before = issues.length;

    if (!(CATEGORY_SLUGS as readonly string[]).includes(first.categorySlug)) {
      issues.push({
        row: first.rowNumber,
        message: "category_slug is not one of the four fixed category slugs.",
      });
    }
    const productResult = adminProductCreateSchema.safeParse({
      categoryId: PLACEHOLDER_CATEGORY_ID,
      slug,
      name: first.productName,
      description: DESCRIPTION,
      productType: first.productType,
      purchaseMode: first.purchaseMode,
    });
    if (!productResult.success) {
      issues.push({
        row: first.rowNumber,
        message: `Not valid: ${columnsOf(productResult.error.issues, PRODUCT_COLUMNS)}.`,
      });
    }

    const sizes: ImportSize[] = [];
    const labels = new Map<string, number>();
    group.forEach((row, position) => {
      if (position > 0) {
        for (const [key, column] of [
          ["productName", "product_name"],
          ["categorySlug", "category_slug"],
          ["productType", "product_type_hint"],
          ["purchaseMode", "purchase_mode"],
        ] as const) {
          if (row[key] !== first[key]) {
            issues.push({
              row: row.rowNumber,
              message: `${column} differs from row ${first.rowNumber} of the same product.`,
            });
          }
        }
      }
      if (row.purchaseMode === "quote") {
        if (position > 0) {
          issues.push({
            row: row.rowNumber,
            message: "A quote product has exactly one row.",
          });
        }
        return;
      }
      const label = row.sizeLabel ?? "";
      const seen = labels.get(label);
      if (seen !== undefined) {
        issues.push({
          row: row.rowNumber,
          message: `Duplicate size_label; first used in row ${seen}.`,
        });
        return;
      }
      labels.set(label, row.rowNumber);

      if (
        row.compareAtCents !== null &&
        row.priceCents !== null &&
        row.compareAtCents <= row.priceCents
      ) {
        issues.push({
          row: row.rowNumber,
          message: "compare_at_price_cents must be above price_cents.",
        });
        return;
      }
      const sizeResult = adminSizeCreateSchema.safeParse({
        label,
        widthIn: row.widthIn,
        heightIn: row.heightIn,
        priceUsdCents: row.priceCents,
        compareAtPriceUsdCents: row.compareAtCents,
        sortOrder: row.sortOrder,
        attributes: row.attributes,
        active: true,
      });
      if (!sizeResult.success) {
        issues.push({
          row: row.rowNumber,
          message: `Not valid: ${columnsOf(sizeResult.error.issues, SIZE_COLUMNS)}.`,
        });
        return;
      }
      sizes.push({
        rowNumber: row.rowNumber,
        create: {
          ...sizeResult.data,
          compareAtPriceUsdCents:
            sizeResult.data.compareAtPriceUsdCents ?? null,
        },
      });
    });

    if (issues.length > before || !productResult.success) continue;
    const { categoryId: _categoryId, ...create } = productResult.data;
    void _categoryId;
    products.push({
      slug,
      name: first.productName,
      categorySlug: first.categorySlug,
      productType: first.productType,
      purchaseMode: first.purchaseMode,
      firstRow: first.rowNumber,
      create,
      sizes,
    });
  }
  return { products, issues };
}

/** Parse then validate. Any issue means `products` is empty: nothing may be written. */
export function loadCatalogue(text: string): {
  products: ImportProduct[];
  issues: ImportIssue[];
} {
  const parsed = parseCatalogueCsv(text);
  if (parsed.issues.length > 0) return { products: [], issues: parsed.issues };
  const validated = validateRows(parsed.rows);
  return validated.issues.length > 0
    ? { products: [], issues: validated.issues }
    : validated;
}
