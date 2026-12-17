import {
  publicCategorySchema,
  publicProductDetailSchema,
  type PublicCategory,
  type PublicProductDetail,
} from "@/server/validators/catalog";

// Pure: turns catalogue rows into the public response shapes. It re-applies
// every visibility rule itself (active category, active product, active size,
// template not tied to an archived size), so correctness never depends on
// row-level security alone.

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
  imageKeys: string[];
  active: boolean;
  sortOrder: number;
};

export type SizeRow = {
  id: string;
  productId: string;
  label: string;
  widthIn: number;
  heightIn: number;
  priceUsdCents: number;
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

export type CatalogRows = {
  categories: CategoryRow[];
  products: ProductRow[];
  sizes: SizeRow[];
  templates: TemplateRow[];
};

/** Lowest price in cents, or null when there are no sizes. */
export function lowestPriceUsdCents(
  sizes: readonly { priceUsdCents: number }[],
): number | null {
  let lowest: number | null = null;
  for (const size of sizes) {
    if (lowest === null || size.priceUsdCents < lowest) {
      lowest = size.priceUsdCents;
    }
  }
  return lowest;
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

/**
 * Visible products in category order, then product order. A product with no
 * active size has no price to show, so it is left out.
 */
export function buildPublicProducts(
  rows: CatalogRows,
  imageUrl: (key: string) => string,
): PublicProductDetail[] {
  const categories = new Map(
    rows.categories.filter((c) => c.active).map((c) => [c.id, c]),
  );
  const sizes = groupBy(
    rows.sizes.filter((size) => size.active),
    (size) => size.productId,
  );
  const templates = groupBy(
    rows.templates.filter((template) => template.active),
    (template) => template.productId,
  );

  const visible = rows.products.flatMap((product) => {
    const category = categories.get(product.categoryId);
    return product.active && category ? [{ product, category }] : [];
  });
  visible.sort(
    (a, b) => byOrder(a.category, b.category) || byOrder(a.product, b.product),
  );

  const result: PublicProductDetail[] = [];
  for (const { product, category } of visible) {
    const productSizes = [...(sizes.get(product.id) ?? [])].sort(byOrder);
    if (productSizes.length === 0) continue;
    const sizeIds = new Set(productSizes.map((size) => size.id));
    const productTemplates = [...(templates.get(product.id) ?? [])]
      .filter(
        (template) =>
          template.productSizeId === null ||
          sizeIds.has(template.productSizeId),
      )
      .sort(byOrder);

    result.push(
      publicProductDetailSchema.parse({
        id: product.id,
        slug: product.slug,
        name: product.name,
        description: product.description,
        productType: product.productType,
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
      }),
    );
  }
  return result;
}

/** Active categories in order, each with its products (from buildPublicProducts). */
export function buildPublicCategories(
  categories: readonly CategoryRow[],
  products: readonly PublicProductDetail[],
): PublicCategory[] {
  const bySlug = groupBy(products, (product) => product.category.slug);
  return categories
    .filter((category) => category.active)
    .sort(byOrder)
    .map((category) =>
      publicCategorySchema.parse({
        slug: category.slug,
        name: category.name,
        description: category.description,
        products: (bySlug.get(category.slug) ?? []).flatMap((product) => {
          const fromPrice = lowestPriceUsdCents(product.sizes);
          return fromPrice === null
            ? []
            : [
                {
                  slug: product.slug,
                  name: product.name,
                  imageUrl: product.images[0]?.url ?? null,
                  fromPriceUsdCents: fromPrice,
                  currency: "USD",
                },
              ];
        }),
      }),
    );
}
