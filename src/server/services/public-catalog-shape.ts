import {
  discountPercent,
  publicCategorySchema,
  type PurchaseMode,
  publicProductDetailSchema,
  publicProductSummarySchema,
  type PublicCategory,
  type PublicProductDetail,
  type PublicProductSummary,
} from "@/server/validators/catalog";

// Pure: turns catalogue rows into the public response shapes. It re-applies
// every visibility rule itself (active category, active product, active size,
// template not tied to an archived size), so correctness never depends on
// row-level security alone. A quote product never shows a size or a price,
// even if a size row reaches it.

export type CategoryRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  sortOrder: number;
  active: boolean;
};

export type ProductRow = {
  id: string;
  categoryId: string;
  slug: string;
  name: string;
  description: string;
  productType: string;
  purchaseMode: PurchaseMode;
  imageKeys: string[];
  active: boolean;
  sortOrder: number;
  compareAtEnabled: boolean;
};

export type SizeRow = {
  id: string;
  productId: string;
  label: string;
  widthIn: number;
  heightIn: number;
  priceUsdCents: number;
  compareAtPriceUsdCents: number | null;
  currency: string;
  attributes: unknown;
  active: boolean;
  sortOrder: number;
};

export type TemplateRow = {
  id: string;
  productId: string;
  productSizeId: string | null;
  variantLabel: string;
  templateImageKey: string;
  printArea: unknown;
  bleedPx: number;
  edgeMode: "none" | "wrap" | "mirror" | null;
  thicknessMm: number | null;
  material: string | null;
  active: boolean;
  sortOrder: number;
};

/**
 * Lowest active size price of one product, picked by the database, with that
 * same size's compare-at price (null when it has none).
 */
export type PriceRow = {
  productId: string;
  fromPriceUsdCents: number;
  fromCompareAtUsdCents: number | null;
};

export type CatalogRows = {
  categories: CategoryRow[];
  products: ProductRow[];
  sizes: SizeRow[];
  templates: TemplateRow[];
};

export type CategorySummaryRows = {
  categories: CategoryRow[];
  products: ProductRow[];
  prices: PriceRow[];
};

/**
 * Without `onInvalidProduct`, a product whose data cannot form a valid public
 * shape fails the whole build. With it, that product is reported by id and
 * left out, so one corrupt row cannot take down a whole list.
 */
export type BuildOptions = {
  onInvalidProduct?: (productId: string) => void;
};

/**
 * The crossed-out price and its calculated discount, or no keys at all. The
 * fields are absent rather than null, and appear only when the product has
 * the feature switched on AND the size itself has a reference price, so a
 * switched-off product can never leak its stored compare-at prices.
 */
function compareAtOf(
  show: boolean,
  priceUsdCents: number,
  compareAtUsdCents: number | null,
) {
  if (!show || compareAtUsdCents === null) return {};
  return {
    compareAtUsdCents,
    discountPercent: discountPercent(priceUsdCents, compareAtUsdCents),
  };
}

type Ordered = { sortOrder: number; id: string };

function byOrder(a: Ordered, b: Ordered): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function groupBy<T>(items: readonly T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

/** Active products in an active category, in category order then product order. */
function visibleProducts(
  categoryRows: readonly CategoryRow[],
  productRows: readonly ProductRow[],
) {
  const categories = new Map(
    categoryRows.filter((c) => c.active).map((c) => [c.id, c]),
  );
  const visible = productRows.flatMap((product) => {
    const category = categories.get(product.categoryId);
    return product.active && category ? [{ product, category }] : [];
  });
  return visible.sort(
    (a, b) => byOrder(a.category, b.category) || byOrder(a.product, b.product),
  );
}

function buildEach<T, R>(
  items: readonly T[],
  productId: (item: T) => string,
  build: (item: T) => R | null,
  options: BuildOptions,
): R[] {
  const result: R[] = [];
  for (const item of items) {
    let built: R | null;
    try {
      built = build(item);
    } catch (error) {
      if (!options.onInvalidProduct) throw error;
      options.onInvalidProduct(productId(item));
      continue;
    }
    if (built !== null) result.push(built);
  }
  return result;
}

/**
 * Visible products in category order, then product order. A buy product with
 * no active size has no price to show, so it is left out. A quote product is
 * listed with sizes [] and only its size-less templates.
 */
export function buildPublicProducts(
  rows: CatalogRows,
  imageUrl: (key: string) => string,
  options: BuildOptions = {},
): PublicProductDetail[] {
  const sizes = groupBy(
    rows.sizes.filter((size) => size.active),
    (size) => size.productId,
  );
  const templates = groupBy(
    rows.templates.filter((template) => template.active),
    (template) => template.productId,
  );

  return buildEach(
    visibleProducts(rows.categories, rows.products),
    ({ product }) => product.id,
    ({ product, category }) => {
      const productSizes =
        product.purchaseMode === "quote"
          ? []
          : [...(sizes.get(product.id) ?? [])].sort(byOrder);
      if (product.purchaseMode === "buy" && productSizes.length === 0) {
        return null;
      }
      const sizeIds = new Set(productSizes.map((size) => size.id));
      const productTemplates = [...(templates.get(product.id) ?? [])]
        .filter(
          (template) =>
            template.productSizeId === null ||
            sizeIds.has(template.productSizeId),
        )
        .sort(byOrder);

      return publicProductDetailSchema.parse({
        id: product.id,
        slug: product.slug,
        name: product.name,
        description: product.description,
        productType: product.productType,
        purchaseMode: product.purchaseMode,
        category: { slug: category.slug, name: category.name },
        images: product.imageKeys.map((key) => ({
          url: imageUrl(key),
          alt: product.name,
        })),
        sizes: productSizes.map((size) => ({
          id: size.id,
          label: size.label,
          attributes: size.attributes,
          widthIn: size.widthIn,
          heightIn: size.heightIn,
          priceUsdCents: size.priceUsdCents,
          ...compareAtOf(
            product.compareAtEnabled,
            size.priceUsdCents,
            size.compareAtPriceUsdCents,
          ),
          currency: size.currency,
        })),
        variants: productTemplates.map((template) => ({
          label: template.variantLabel,
          thicknessMm: template.thicknessMm,
          material: template.material,
          sizeId: template.productSizeId,
        })),
        templates: productTemplates.map((template) => ({
          id: template.id,
          sizeId: template.productSizeId,
          variantLabel: template.variantLabel,
          templateImageUrl: imageUrl(template.templateImageKey),
          printArea: template.printArea,
          bleedPx: template.bleedPx,
          edgeMode: template.edgeMode ?? "none",
          thicknessMm: template.thicknessMm,
          material: template.material,
        })),
      });
    },
    options,
  );
}

/**
 * Active categories in order, each with summaries of its visible products.
 * A buy product without a price row has no active size and is left out; a
 * quote product is listed with a null price. Only the
 * fields a summary returns are checked, so data it never shows (templates,
 * size attributes) cannot hide a product here.
 */
export function buildPublicCategories(
  rows: CategorySummaryRows,
  imageUrl: (key: string) => string,
  options: BuildOptions = {},
): PublicCategory[] {
  const prices = new Map(rows.prices.map((row) => [row.productId, row]));
  const summaries = buildEach(
    visibleProducts(rows.categories, rows.products),
    ({ product }) => product.id,
    ({ product, category }) => {
      const price =
        product.purchaseMode === "quote" ? null : prices.get(product.id);
      if (price === undefined) return null;
      const fromPrice = price === null ? null : price.fromPriceUsdCents;
      const [firstKey] = product.imageKeys;
      // The block describes the same size that sets the from-price.
      const compareAt =
        price === null
          ? {}
          : compareAtOf(
              product.compareAtEnabled,
              price.fromPriceUsdCents,
              price.fromCompareAtUsdCents,
            );
      const summary: PublicProductSummary = publicProductSummarySchema.parse({
        slug: product.slug,
        name: product.name,
        purchaseMode: product.purchaseMode,
        imageUrl: firstKey === undefined ? null : imageUrl(firstKey),
        fromPriceUsdCents: fromPrice,
        ...("compareAtUsdCents" in compareAt
          ? {
              fromCompareAtUsdCents: compareAt.compareAtUsdCents,
              fromDiscountPercent: compareAt.discountPercent,
            }
          : {}),
        currency: "USD",
      });
      return { categoryId: category.id, summary };
    },
    options,
  );
  const byCategory = groupBy(summaries, (item) => item.categoryId);

  return rows.categories
    .filter((category) => category.active)
    .sort(byOrder)
    .map((category) =>
      publicCategorySchema.parse({
        slug: category.slug,
        name: category.name,
        description: category.description,
        products: (byCategory.get(category.id) ?? []).map(
          (item) => item.summary,
        ),
      }),
    );
}
