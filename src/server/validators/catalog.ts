import { z } from "zod";

// Shared by the server and the storefront. Input schemas are strict; output
// schemas are deliberately NOT strict: they strip every field they do not
// name, so an internal column (active, timestamps, storage keys, sort order)
// can never reach a public response even if a query selects it by mistake.

/** The four fixed launch categories (docs/api-contract.md). */
export const CATEGORY_SLUGS = [
  "canvas-wall-art",
  "posters-framed-prints",
  "home-lifestyle",
  "personalized-gifts",
] as const;

export const categorySlugSchema = z.enum(CATEGORY_SLUGS);
export type CategorySlug = z.infer<typeof categorySlugSchema>;

export const productSlugSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const productSlugParamsSchema = z.strictObject({
  slug: productSlugSchema,
});

export const productsQuerySchema = z.strictObject({
  category: categorySlugSchema,
});

/**
 * Query string to a plain object for strict parsing. A repeated parameter
 * becomes an array, which the schemas reject, instead of silently keeping
 * only one of the values.
 */
export function searchParamsToObject(
  params: URLSearchParams,
): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    result[key] = values.length === 1 ? (values[0] ?? "") : values;
  }
  return result;
}

const priceUsdCents = z.int().min(1).max(1_000_000);

/** "buy": priced sizes and checkout. "quote": no sizes, a requirement form. */
export const purchaseModeSchema = z.enum(["buy", "quote"]);
export type PurchaseMode = z.infer<typeof purchaseModeSchema>;

function quoteHasNoSizes(
  product: { purchaseMode: PurchaseMode; sizes: unknown[] },
  ctx: z.RefinementCtx,
) {
  if (product.purchaseMode === "quote" && product.sizes.length > 0) {
    ctx.addIssue({
      code: "custom",
      path: ["sizes"],
      message: "A quote product has no sizes.",
    });
  }
}

const publicImageSchema = z.object({ url: z.string().min(1), alt: z.string() });

export const publicSizeSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  attributes: z.record(z.string(), z.string()).default({}),
  widthIn: z.number().positive(),
  heightIn: z.number().positive(),
  priceUsdCents,
  currency: z.literal("USD"),
});

export const publicVariantSchema = z.object({
  label: z.string(),
  thicknessMm: z.number().nullable(),
  material: z.string().nullable(),
  sizeId: z.uuid().nullable(),
});

/** Pixels of the template image at natural size, origin top-left. */
export const printAreaSchema = z.object({
  x: z.number().min(0),
  y: z.number().min(0),
  width: z.number().positive(),
  height: z.number().positive(),
});

export const publicTemplateSchema = z.object({
  id: z.uuid(),
  sizeId: z.uuid().nullable(),
  variantLabel: z.string(),
  templateImageUrl: z.string().min(1),
  printArea: printAreaSchema,
  bleedPx: z.int().min(0),
  edgeMode: z.enum(["none", "wrap", "mirror"]),
  thicknessMm: z.number().nullable(),
  material: z.string().nullable(),
});

const publicProductFields = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  productType: z.string(),
  purchaseMode: purchaseModeSchema,
  category: z.object({ slug: z.string(), name: z.string() }),
  images: z.array(publicImageSchema),
  sizes: z.array(publicSizeSchema),
  variants: z.array(publicVariantSchema),
});

/** One item of GET /api/products. A quote product's sizes are always []. */
export const publicProductSchema =
  publicProductFields.superRefine(quoteHasNoSizes);

/** GET /api/products/[slug]: a list item plus its templates. */
export const publicProductDetailSchema = publicProductFields
  .extend({ templates: z.array(publicTemplateSchema) })
  .superRefine(quoteHasNoSizes);

/**
 * One product of a GET /api/categories category. fromPriceUsdCents is the
 * lowest active size price of a buy product, and null for a quote product.
 */
export const publicProductSummarySchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    purchaseMode: purchaseModeSchema,
    imageUrl: z.string().nullable(),
    fromPriceUsdCents: priceUsdCents.nullable(),
    currency: z.literal("USD"),
  })
  .superRefine((summary, ctx) => {
    if (
      (summary.purchaseMode === "quote") !==
      (summary.fromPriceUsdCents === null)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["fromPriceUsdCents"],
        message: "Only a quote product has no price.",
      });
    }
  });

/** One item of GET /api/categories. */
export const publicCategorySchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  products: z.array(publicProductSummarySchema),
});

export const publicCategoriesResponseSchema = z.object({
  categories: z.array(publicCategorySchema),
});

export const publicProductsResponseSchema = z.object({
  products: z.array(publicProductSchema),
});

export type PublicSize = z.infer<typeof publicSizeSchema>;
export type PublicProduct = z.infer<typeof publicProductSchema>;
export type PublicProductDetail = z.infer<typeof publicProductDetailSchema>;
export type PublicProductSummary = z.infer<typeof publicProductSummarySchema>;
export type PublicCategory = z.infer<typeof publicCategorySchema>;
