import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import { withDbActor, type DbTransaction } from "@/server/db/client";
import {
  categories,
  products,
  productSizes,
  productTemplates,
} from "@/server/db/schema";
import { createStorageService } from "@/server/storage/service";
import {
  productSlugSchema,
  publicProductDetailSchema,
  publicProductSchema,
  type CategorySlug,
  type PublicCategory,
  type PublicProduct,
  type PublicProductDetail,
} from "@/server/validators/catalog";

import { CatalogError } from "./catalog-errors";
import {
  buildPublicCategories,
  buildPublicProducts,
  type CatalogRows,
  type CategorySummaryRows,
} from "./public-catalog-shape";

export type { CatalogRows, CategorySummaryRows } from "./public-catalog-shape";

const PUBLIC_ACTOR = { kind: "public" } as const;
const PRODUCT_IMAGES_BUCKET = "product-images";

const categoryColumns = {
  id: categories.id,
  slug: categories.slug,
  name: categories.name,
  description: categories.description,
  sortOrder: categories.sortOrder,
  active: categories.active,
};

const productColumns = {
  id: products.id,
  categoryId: products.categoryId,
  slug: products.slug,
  name: products.name,
  description: products.description,
  productType: products.productType,
  purchaseMode: products.purchaseMode,
  imageKeys: products.imageKeys,
  active: products.active,
  sortOrder: products.sortOrder,
  compareAtEnabled: products.compareAtEnabled,
};

const emptyRows: CatalogRows = {
  categories: [],
  products: [],
  sizes: [],
  templates: [],
};

/** Sizes and templates of the given products, active rows only. */
async function loadChildren(
  tx: DbTransaction,
  categoryRows: CatalogRows["categories"],
  productRows: CatalogRows["products"],
): Promise<CatalogRows> {
  if (productRows.length === 0) {
    return { ...emptyRows, categories: categoryRows };
  }
  const productIds = productRows.map((product) => product.id);
  const sizes = await tx
    .select({
      id: productSizes.id,
      productId: productSizes.productId,
      label: productSizes.label,
      widthIn: productSizes.widthIn,
      heightIn: productSizes.heightIn,
      priceUsdCents: productSizes.priceUsdCents,
      compareAtPriceUsdCents: productSizes.compareAtPriceUsdCents,
      currency: productSizes.currency,
      attributes: productSizes.attributes,
      active: productSizes.active,
      sortOrder: productSizes.sortOrder,
    })
    .from(productSizes)
    .where(
      and(
        inArray(productSizes.productId, productIds),
        eq(productSizes.active, true),
      ),
    )
    .orderBy(asc(productSizes.sortOrder), asc(productSizes.id));
  const templates = await tx
    .select({
      id: productTemplates.id,
      productId: productTemplates.productId,
      productSizeId: productTemplates.productSizeId,
      variantLabel: productTemplates.variantLabel,
      templateImageKey: productTemplates.templateImageKey,
      printArea: productTemplates.printArea,
      bleedPx: productTemplates.bleedPx,
      edgeMode: productTemplates.edgeMode,
      thicknessMm: productTemplates.thicknessMm,
      material: productTemplates.material,
      active: productTemplates.active,
      sortOrder: productTemplates.sortOrder,
    })
    .from(productTemplates)
    .where(
      and(
        inArray(productTemplates.productId, productIds),
        eq(productTemplates.active, true),
      ),
    )
    .orderBy(asc(productTemplates.sortOrder), asc(productTemplates.id));
  return { categories: categoryRows, products: productRows, sizes, templates };
}

/**
 * Category summaries need only each product's cheapest active size, so the
 * database picks that one row (DISTINCT ON, one statement whatever the
 * number of sizes) instead of returning every size and template. The
 * compare-at price must come from that same size, so a plain min() over the
 * prices is not enough. The id breaks a price tie so the pick is stable.
 */
async function loadSummaries(tx: DbTransaction): Promise<CategorySummaryRows> {
  const categoryRows = await tx
    .select(categoryColumns)
    .from(categories)
    .where(eq(categories.active, true))
    .orderBy(asc(categories.sortOrder), asc(categories.id));
  const productRows = await tx
    .select(productColumns)
    .from(products)
    .where(eq(products.active, true))
    .orderBy(asc(products.sortOrder), asc(products.id));
  if (productRows.length === 0) {
    return { categories: categoryRows, products: [], prices: [] };
  }
  const priceRows = await tx
    .selectDistinctOn([productSizes.productId], {
      productId: productSizes.productId,
      fromPriceUsdCents: productSizes.priceUsdCents,
      fromCompareAtUsdCents: productSizes.compareAtPriceUsdCents,
    })
    .from(productSizes)
    .where(
      and(
        inArray(
          productSizes.productId,
          productRows.map((product) => product.id),
        ),
        eq(productSizes.active, true),
      ),
    )
    .orderBy(
      asc(productSizes.productId),
      asc(productSizes.priceUsdCents),
      asc(productSizes.id),
    );
  return {
    categories: categoryRows,
    products: productRows,
    prices: priceRows,
  };
}

async function loadByCategory(
  tx: DbTransaction,
  slug: CategorySlug,
): Promise<CatalogRows> {
  const categoryRows = await tx
    .select(categoryColumns)
    .from(categories)
    .where(and(eq(categories.slug, slug), eq(categories.active, true)))
    .limit(1);
  const [category] = categoryRows;
  if (!category) return emptyRows;
  const productRows = await tx
    .select(productColumns)
    .from(products)
    .where(and(eq(products.categoryId, category.id), eq(products.active, true)))
    .orderBy(asc(products.sortOrder), asc(products.id));
  return loadChildren(tx, categoryRows, productRows);
}

async function loadBySlug(
  tx: DbTransaction,
  slug: string,
): Promise<CatalogRows> {
  const productRows = await tx
    .select(productColumns)
    .from(products)
    .where(and(eq(products.slug, slug), eq(products.active, true)))
    .limit(1);
  const [product] = productRows;
  if (!product) return emptyRows;
  const categoryRows = await tx
    .select(categoryColumns)
    .from(categories)
    .where(
      and(eq(categories.id, product.categoryId), eq(categories.active, true)),
    )
    .limit(1);
  return loadChildren(tx, categoryRows, productRows);
}

export type PublicCatalogDeps = {
  productImageUrl(bucket: string, key: string): string;
};

/**
 * Public catalogue reads. Runs as the explicit public actor with no auth
 * guard, selects only the columns the public shapes need, and re-applies the
 * visibility rules in code (see public-catalog-shape.ts). Prices come only
 * from the database, as integer cents.
 */
export function createPublicCatalogService(deps: PublicCatalogDeps) {
  const imageUrl = (key: string) =>
    deps.productImageUrl(PRODUCT_IMAGES_BUCKET, key);
  // Lists skip a product whose stored data cannot form a valid public shape.
  // The log carries the product id only: never the data or the error.
  const listOptions = {
    onInvalidProduct(productId: string) {
      console.error(
        JSON.stringify({ event: "catalog_product_skipped", productId }),
      );
    },
  };

  async function read<R, T>(
    load: (tx: DbTransaction) => Promise<R>,
    shape: (rows: R) => T,
  ): Promise<T> {
    let rows: R;
    try {
      rows = await withDbActor(PUBLIC_ACTOR, load);
    } catch {
      throw new CatalogError("data_failure");
    }
    try {
      return shape(rows);
    } catch (error) {
      if (error instanceof CatalogError) throw error;
      throw new CatalogError("data_failure");
    }
  }

  return {
    listCategories(): Promise<PublicCategory[]> {
      return read(loadSummaries, (rows) =>
        buildPublicCategories(rows, imageUrl, listOptions),
      );
    },

    listProducts(category: CategorySlug): Promise<PublicProduct[]> {
      return read(
        (tx) => loadByCategory(tx, category),
        (rows) => {
          const found = rows.categories.find(
            (row) => row.slug === category && row.active,
          );
          if (!found) throw new CatalogError("not_found");
          return buildPublicProducts(rows, imageUrl, listOptions).map(
            (product) => publicProductSchema.parse(product),
          );
        },
      );
    },

    getProduct(slug: string): Promise<PublicProductDetail> {
      const parsed = productSlugSchema.safeParse(slug);
      if (!parsed.success) return Promise.reject(new CatalogError("not_found"));
      return read(
        (tx) => loadBySlug(tx, parsed.data),
        (rows) => {
          const [product] = buildPublicProducts(rows, imageUrl).filter(
            (candidate) => candidate.slug === parsed.data,
          );
          if (!product) throw new CatalogError("not_found");
          return publicProductDetailSchema.parse(product);
        },
      );
    },
  };
}

let instance: ReturnType<typeof createPublicCatalogService> | undefined;

/** The shared instance, built on first use so importing never needs configuration. */
export function publicCatalog() {
  instance ??= createPublicCatalogService(createStorageService());
  return instance;
}
