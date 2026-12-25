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

/**
 * The crossed-out reference price as a whole-number discount:
 * floor((1 - price / compareAt) * 100), in integer arithmetic so a value such
 * as 6600 of 10000 gives 34 and not 33. Never stored.
 */
export function discountPercent(
  priceUsdCents: number,
  compareAtUsdCents: number,
): number {
  return Math.floor(
    ((compareAtUsdCents - priceUsdCents) * 100) / compareAtUsdCents,
  );
}

const compareAtUsdCents = z.int().min(2).max(1_000_000);
/** 0 is possible (a one cent saving on $10,000); 100 is not. */
const discountPercentSchema = z.int().min(0).max(99);

/**
 * Both compare-at fields are present together or not at all: a response never
 * carries them as null, so the storefront shows the crossed-out price exactly
 * when it sees them.
 */
function comparePair(
  compareAt: number | undefined,
  discount: number | undefined,
  price: number | null,
  ctx: z.RefinementCtx,
  path: [string, string],
) {
  if (compareAt === undefined && discount === undefined) return;
  if (compareAt === undefined || discount === undefined || price === null) {
    ctx.addIssue({
      code: "custom",
      path: [path[0]],
      message: "The compare-at price and its discount go together.",
    });
    return;
  }
  if (compareAt <= price) {
    ctx.addIssue({
      code: "custom",
      path: [path[0]],
      message: "A compare-at price is above the price.",
    });
    return;
  }
  if (discount !== discountPercent(price, compareAt)) {
    ctx.addIssue({
      code: "custom",
      path: [path[1]],
      message: "The discount must be calculated from the two prices.",
    });
  }
}

export const publicSizeSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    attributes: z.record(z.string(), z.string()).default({}),
    widthIn: z.number().positive(),
    heightIn: z.number().positive(),
    priceUsdCents,
    compareAtUsdCents: compareAtUsdCents.optional(),
    discountPercent: discountPercentSchema.optional(),
    currency: z.literal("USD"),
  })
  .superRefine((size, ctx) =>
    comparePair(
      size.compareAtUsdCents,
      size.discountPercent,
      size.priceUsdCents,
      ctx,
      ["compareAtUsdCents", "discountPercent"],
    ),
  );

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
    fromCompareAtUsdCents: compareAtUsdCents.optional(),
    fromDiscountPercent: discountPercentSchema.optional(),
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
    // The block describes the size that sets fromPriceUsdCents.
    comparePair(
      summary.fromCompareAtUsdCents,
      summary.fromDiscountPercent,
      summary.fromPriceUsdCents,
      ctx,
      ["fromCompareAtUsdCents", "fromDiscountPercent"],
    );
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

export const auditEntities = [
  "category",
  "product",
  "size",
  "template",
] as const;
export type AuditEntity = (typeof auditEntities)[number];

/** Every action Phase 2a admin writes may record in admin_audit_log. */
export const auditActionSchema = z.enum([
  ...auditEntities.flatMap((entity) =>
    (["create", "update", "archive", "restore"] as const).map(
      (verb) => `${entity}.${verb}` as const,
    ),
  ),
  "product.images_update",
  "product.template_image_upload",
  "product.catalogue_import",
]);
export type AuditAction = z.infer<typeof auditActionSchema>;

// Refused beyond ASCII controls: C1 controls, the Unicode line and paragraph
// separators, and bidirectional override and isolate characters, which can
// make admin text display differently from what it contains.
const hasForbiddenCharacter = (value: string, allowLineFeed: boolean) =>
  [...value].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    if (character === "<" || character === ">") return true;
    if (code === 0x0a) return !allowLineFeed;
    return (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    );
  });

/**
 * Admin text: counted in characters (code points), with no `<`, `>` or
 * control characters. Single-line unless `multiline` allows `\n`.
 */
export function safeText(
  min: number,
  max: number,
  options: { multiline?: boolean } = {},
) {
  return z
    .string()
    .refine(
      (value) => {
        const length = [...value].length;
        return length >= min && length <= max;
      },
      { message: "Invalid length." },
    )
    .refine(
      (value) => !hasForbiddenCharacter(value, options.multiline ?? false),
      {
        message: "Invalid characters.",
      },
    );
}

/** At most 6000 UTF-8 bytes so old and new text fit one audit row (16 KiB). */
const DESCRIPTION_MAX_BYTES = 6000;
export const adminDescriptionSchema = safeText(0, 2000, {
  multiline: true,
}).refine(
  (value) => new TextEncoder().encode(value).length <= DESCRIPTION_MAX_BYTES,
  { message: "Too many bytes." },
);

export const adminNameSchema = safeText(1, 120);
export const adminSortOrderSchema = z.number().int().min(0).max(10000);

/** ISO 8601 UTC with a trailing Z, the value of a record's updatedAt. */
export const expectedUpdatedAtSchema = z.iso.datetime();

const hasFieldBesidesExpectedUpdatedAt = (value: Record<string, unknown>) =>
  Object.entries(value).some(
    ([key, field]) => key !== "expectedUpdatedAt" && field !== undefined,
  );

export const adminCategoryPatchSchema = z
  .strictObject({
    name: adminNameSchema.optional(),
    description: adminDescriptionSchema.optional(),
    sortOrder: adminSortOrderSchema.optional(),
    active: z.boolean().optional(),
    expectedUpdatedAt: expectedUpdatedAtSchema,
  })
  .refine(hasFieldBesidesExpectedUpdatedAt, {
    message: "At least one field to change is required.",
  });
export type AdminCategoryPatch = z.infer<typeof adminCategoryPatchSchema>;

export const adminCategorySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  sortOrder: z.number().int(),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AdminCategory = z.infer<typeof adminCategorySchema>;

export const adminCategoriesResponseSchema = z.object({
  categories: z.array(adminCategorySchema),
});

export const adminProductTypeSchema = z.string().regex(/^[a-z0-9_-]{1,40}$/);
export const adminImageKeySchema = z.string().min(1).max(300);

export const adminProductCreateSchema = z.strictObject({
  categoryId: z.uuid(),
  slug: productSlugSchema,
  name: adminNameSchema,
  description: adminDescriptionSchema,
  productType: adminProductTypeSchema,
  purchaseMode: purchaseModeSchema.optional(),
  sortOrder: adminSortOrderSchema.optional(),
});
export type AdminProductCreate = z.infer<typeof adminProductCreateSchema>;

export const adminProductPatchSchema = z
  .strictObject({
    categoryId: z.uuid().optional(),
    slug: productSlugSchema.optional(),
    name: adminNameSchema.optional(),
    description: adminDescriptionSchema.optional(),
    productType: adminProductTypeSchema.optional(),
    purchaseMode: purchaseModeSchema.optional(),
    sortOrder: adminSortOrderSchema.optional(),
    active: z.boolean().optional(),
    // Switching this on needs a compare-at price on every active size; the
    // service decides that under the product row lock.
    compareAtEnabled: z.boolean().optional(),
    imageKeys: z
      .array(adminImageKeySchema)
      .max(10)
      .refine((keys) => new Set(keys).size === keys.length, {
        message: "Duplicate image keys.",
      })
      .optional(),
    expectedUpdatedAt: expectedUpdatedAtSchema,
  })
  .refine(hasFieldBesidesExpectedUpdatedAt, {
    message: "At least one field to change is required.",
  });
export type AdminProductPatch = z.infer<typeof adminProductPatchSchema>;

export const adminProductsQuerySchema = z.strictObject({
  category: productSlugSchema.optional(),
  status: z.enum(["active", "archived", "all"]).default("all"),
});
export type AdminProductsQuery = z.infer<typeof adminProductsQuerySchema>;

const adminCategoryRefSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
});

export const productSummarySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  productType: z.string(),
  purchaseMode: purchaseModeSchema,
  category: adminCategoryRefSchema,
  sortOrder: z.number().int(),
  active: z.boolean(),
  imageCount: z.number().int().min(0),
  activeSizeCount: z.number().int().min(0),
  fromPriceUsdCents: priceUsdCents.nullable(),
  currency: z.literal("USD"),
  compareAtEnabled: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ProductSummary = z.infer<typeof productSummarySchema>;

export const adminProductsResponseSchema = z.object({
  products: z.array(productSummarySchema),
});

/** Greater than 0, at most 9999.99, at most 2 decimals (numeric(6,2)). */
export const adminDimensionSchema = z
  .number()
  .gt(0)
  .max(9999.99)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: "At most 2 decimal places.",
  });

const RESERVED_ATTRIBUTE_NAMES = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const adminAttributeName = z
  .string()
  .regex(/^[a-z0-9_]{1,32}$/)
  .refine((name) => !RESERVED_ATTRIBUTE_NAMES.has(name), {
    message: "Reserved attribute name.",
  });

/** Zod's record drops an own `__proto__` key silently, so reserved names are checked on the raw input. */
const noReservedAttributeNames = z.unknown().superRefine((value, ctx) => {
  if (typeof value !== "object" || value === null) return;
  for (const name of Object.getOwnPropertyNames(value)) {
    if (RESERVED_ATTRIBUTE_NAMES.has(name)) {
      ctx.addIssue({ code: "custom", message: "Reserved attribute name." });
      return;
    }
  }
});

/** Option name to display text; never a price. The whole map is replaced on PATCH. */
export const adminSizeAttributesSchema = noReservedAttributeNames.pipe(
  z
    .record(adminAttributeName, safeText(1, 64))
    .refine((attributes) => Object.keys(attributes).length <= 8, {
      message: "At most 8 attributes.",
    }),
);

const adminPriceSchema = z.int().min(1).max(1_000_000);
// Above the price, so 1 cent can never be one. The service compares it with
// the price the write leaves behind; the database check does so again.
const adminCompareAtSchema = z.int().min(2).max(1_000_000).nullable();
const adminSizeLabelSchema = safeText(1, 120);

export const adminSizeCreateSchema = z.strictObject({
  label: adminSizeLabelSchema,
  widthIn: adminDimensionSchema,
  heightIn: adminDimensionSchema,
  priceUsdCents: adminPriceSchema,
  compareAtPriceUsdCents: adminCompareAtSchema.optional(),
  sortOrder: adminSortOrderSchema.optional(),
  active: z.boolean().optional(),
  attributes: adminSizeAttributesSchema.optional(),
});
export type AdminSizeCreate = z.infer<typeof adminSizeCreateSchema>;

export const adminSizePatchSchema = z
  .strictObject({
    label: adminSizeLabelSchema.optional(),
    widthIn: adminDimensionSchema.optional(),
    heightIn: adminDimensionSchema.optional(),
    priceUsdCents: adminPriceSchema.optional(),
    compareAtPriceUsdCents: adminCompareAtSchema.optional(),
    sortOrder: adminSortOrderSchema.optional(),
    active: z.boolean().optional(),
    attributes: adminSizeAttributesSchema.optional(),
    expectedUpdatedAt: expectedUpdatedAtSchema,
  })
  .refine(hasFieldBesidesExpectedUpdatedAt, {
    message: "At least one field to change is required.",
  });
export type AdminSizePatch = z.infer<typeof adminSizePatchSchema>;

export const adminSizeSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  widthIn: z.number().positive(),
  heightIn: z.number().positive(),
  priceUsdCents,
  compareAtPriceUsdCents: z.int().min(2).max(1_000_000).nullable(),
  currency: z.literal("USD"),
  attributes: z.record(z.string(), z.string()),
  sortOrder: z.number().int(),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AdminSize = z.infer<typeof adminSizeSchema>;

/** Bounds of the template canvas, in pixels. */
const TEMPLATE_CANVAS_PX = 2400;

export const adminPrintAreaSchema = z
  .strictObject({
    x: z.int().min(0),
    y: z.int().min(0),
    width: z.int().min(1),
    height: z.int().min(1),
  })
  .refine(
    (area) =>
      area.x + area.width <= TEMPLATE_CANVAS_PX &&
      area.y + area.height <= TEMPLATE_CANVAS_PX,
    { message: "The print area must fit the template." },
  );

const UUID_LOWER =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Exactly templates/{productId}/{uuid}.png; the id is the URL product. */
export function templateImageKeySchema(productId: string) {
  const key = new RegExp(
    "^templates/" + productId.toLowerCase() + "/" + UUID_LOWER + "\\.png$",
  );
  return z.string().regex(key);
}

const adminBleedSchema = z.int().min(0).max(300);
const adminEdgeModeSchema = z.enum(["none", "wrap", "mirror"]);
const adminVariantLabelSchema = safeText(1, 80);
const adminMaterialSchema = safeText(1, 60);

/** productId is the verified URL product; it fixes the storage key prefix. */
export const adminTemplateCreateSchema = (productId: string) =>
  z.strictObject({
    sizeId: z.uuid().nullable().optional(),
    variantLabel: adminVariantLabelSchema,
    templateImageKey: templateImageKeySchema(productId),
    printArea: adminPrintAreaSchema,
    bleedPx: adminBleedSchema,
    edgeMode: adminEdgeModeSchema,
    thicknessMm: adminDimensionSchema.nullable().optional(),
    material: adminMaterialSchema.nullable().optional(),
    sortOrder: adminSortOrderSchema.optional(),
  });
export type AdminTemplateCreate = z.infer<
  ReturnType<typeof adminTemplateCreateSchema>
>;

export const adminTemplatePatchSchema = (productId: string) =>
  z
    .strictObject({
      sizeId: z.uuid().nullable().optional(),
      variantLabel: adminVariantLabelSchema.optional(),
      templateImageKey: templateImageKeySchema(productId).optional(),
      printArea: adminPrintAreaSchema.optional(),
      bleedPx: adminBleedSchema.optional(),
      edgeMode: adminEdgeModeSchema.optional(),
      thicknessMm: adminDimensionSchema.nullable().optional(),
      material: adminMaterialSchema.nullable().optional(),
      sortOrder: adminSortOrderSchema.optional(),
      active: z.boolean().optional(),
      expectedUpdatedAt: expectedUpdatedAtSchema,
    })
    .refine(hasFieldBesidesExpectedUpdatedAt, {
      message: "At least one field to change is required.",
    });
export type AdminTemplatePatch = z.infer<
  ReturnType<typeof adminTemplatePatchSchema>
>;

export const adminTemplateSchema = z.object({
  id: z.uuid(),
  sizeId: z.uuid().nullable(),
  variantLabel: z.string(),
  templateImageKey: z.string(),
  templateImageUrl: z.string().min(1),
  printArea: printAreaSchema,
  bleedPx: z.int().min(0),
  edgeMode: z.enum(["none", "wrap", "mirror"]),
  thicknessMm: z.number().nullable(),
  material: z.string().nullable(),
  sortOrder: z.number().int(),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AdminTemplate = z.infer<typeof adminTemplateSchema>;

export const adminProductDetailSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  productType: z.string(),
  purchaseMode: purchaseModeSchema,
  category: adminCategoryRefSchema,
  sortOrder: z.number().int(),
  active: z.boolean(),
  compareAtEnabled: z.boolean(),
  imageKeys: z.array(z.string()),
  images: z.array(z.object({ key: z.string(), url: z.string().min(1) })),
  sizes: z.array(adminSizeSchema),
  templates: z.array(adminTemplateSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AdminProductDetail = z.infer<typeof adminProductDetailSchema>;

/** The multipart `purpose` field of POST /api/admin/products/[id]/images. */
export const imageUploadPurposeSchema = z.enum(["gallery", "template"]);
export type ImageUploadPurpose = z.infer<typeof imageUploadPurposeSchema>;

/** Response of a template image upload; `key` goes into a template write. */
export const adminTemplateImageUploadSchema = z.strictObject({
  key: z.string().min(1),
  url: z.string().min(1),
  width: z.int().min(1),
  height: z.int().min(1),
  downscaled: z.boolean(),
});
export type AdminTemplateImageUpload = z.infer<
  typeof adminTemplateImageUploadSchema
>;
