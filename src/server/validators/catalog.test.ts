import { describe, expect, test } from "vitest";

import {
  CATEGORY_SLUGS,
  categorySlugSchema,
  productSlugParamsSchema,
  productsQuerySchema,
  publicProductSummarySchema,
  purchaseModeSchema,
  publicCategoriesResponseSchema,
  publicCategorySchema,
  publicProductDetailSchema,
  publicProductSchema,
  publicProductsResponseSchema,
  publicSizeSchema,
  searchParamsToObject,
} from "./catalog";

const productId = "11111111-1111-4111-8111-111111111111";
const sizeId = "22222222-2222-4222-8222-222222222222";
const templateId = "33333333-3333-4333-8333-333333333333";

/** A service result with every internal field a careless query could return. */
function leakySize() {
  return {
    id: sizeId,
    label: "12 x 16 in",
    attributes: { shape: "Circle" },
    widthIn: 12,
    heightIn: 16,
    priceUsdCents: 4900,
    currency: "USD",
    active: true,
    sortOrder: 3,
    productId,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
  };
}

function leakyProduct() {
  return {
    id: productId,
    slug: "sample-canvas",
    name: "Sample canvas",
    description: "Synthetic test product",
    productType: "canvas",
    purchaseMode: "buy",
    category: {
      slug: "canvas-wall-art",
      name: "Canvas & Wall Art",
      id: "44444444-4444-4444-8444-444444444444",
      active: true,
    },
    images: [
      {
        url: "https://storage.invalid/product-images/products/a.webp",
        alt: "Sample canvas",
        key: "products/a.webp",
      },
    ],
    imageKeys: ["products/a.webp"],
    sizes: [leakySize()],
    variants: [
      {
        label: "Wall canvas",
        thicknessMm: 38,
        material: "canvas",
        sizeId: null,
        active: true,
        sortOrder: 1,
      },
    ],
    active: true,
    sortOrder: 5,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
  };
}

function leakyTemplate() {
  return {
    id: templateId,
    sizeId: null,
    variantLabel: "Wall canvas",
    templateImageUrl: "https://storage.invalid/product-images/templates/a.png",
    printArea: { x: 0, y: 0, width: 1200, height: 1600, extra: "x" },
    bleedPx: 30,
    edgeMode: "wrap",
    thicknessMm: 38,
    material: "canvas",
    templateImageKey: "templates/a.png",
    active: true,
    sortOrder: 1,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
  };
}

const INTERNAL_FIELDS = [
  "active",
  "sortOrder",
  "createdAt",
  "updatedAt",
  "imageKeys",
  "templateImageKey",
  "key",
  "productId",
];

/** Every key at every depth, so a leak anywhere in a response is caught. */
function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys);
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => [
      key,
      ...allKeys(child),
    ]);
  }
  return [];
}

describe("category slug", () => {
  test("is exactly the four fixed launch slugs", () => {
    expect([...CATEGORY_SLUGS]).toEqual([
      "canvas-wall-art",
      "posters-framed-prints",
      "home-lifestyle",
      "personalized-gifts",
    ]);
  });

  test.each(CATEGORY_SLUGS)("accepts %s", (slug) => {
    expect(categorySlugSchema.parse(slug)).toBe(slug);
  });

  test.each([
    "unknown-category",
    "Canvas-Wall-Art",
    " canvas-wall-art",
    "canvas-wall-art ",
    "",
    "catalogue-archived",
    "canvas-wall-art/../x",
    null,
    undefined,
    7,
    ["canvas-wall-art"],
  ])("rejects %j", (value) => {
    expect(categorySlugSchema.safeParse(value).success).toBe(false);
  });
});

describe("products query", () => {
  test("requires a category", () => {
    expect(productsQuerySchema.safeParse({}).success).toBe(false);
  });

  test("rejects an unknown category slug", () => {
    expect(productsQuerySchema.safeParse({ category: "gadgets" }).success).toBe(
      false,
    );
  });

  test("rejects unknown keys such as an injected price or id", () => {
    for (const extra of [{ currency: "USD" }, { id: productId }, { x: "1" }]) {
      expect(
        productsQuerySchema.safeParse({ category: "home-lifestyle", ...extra })
          .success,
      ).toBe(false);
    }
  });

  test("accepts a fixed slug", () => {
    expect(productsQuerySchema.parse({ category: "home-lifestyle" })).toEqual({
      category: "home-lifestyle",
    });
  });

  test("turns repeated parameters into an array that is then rejected", () => {
    const object = searchParamsToObject(
      new URLSearchParams("category=home-lifestyle&category=canvas-wall-art"),
    );
    expect(object).toEqual({
      category: ["home-lifestyle", "canvas-wall-art"],
    });
    expect(productsQuerySchema.safeParse(object).success).toBe(false);
  });

  test("keeps single parameters as plain strings", () => {
    expect(
      searchParamsToObject(new URLSearchParams("category=home-lifestyle")),
    ).toEqual({ category: "home-lifestyle" });
  });
});

describe("product slug params", () => {
  test.each(["classic-canvas", "a", "poster-12x16", "3d-crystal-cube"])(
    "accepts %s",
    (slug) => {
      expect(productSlugParamsSchema.parse({ slug })).toEqual({ slug });
    },
  );

  test.each([
    "",
    "Classic-Canvas",
    "bad_slug",
    "-leading",
    "trailing-",
    "double--hyphen",
    "a/b",
    "..",
    "a".repeat(201),
  ])("rejects %j", (slug) => {
    expect(productSlugParamsSchema.safeParse({ slug }).success).toBe(false);
  });

  test("rejects unknown keys", () => {
    expect(
      productSlugParamsSchema.safeParse({ slug: "a", id: productId }).success,
    ).toBe(false);
  });
});

describe("public output schemas", () => {
  test("publicProductSchema strips active, timestamps, keys and sort order", () => {
    const parsed = publicProductSchema.parse(leakyProduct());
    const leaked = allKeys(parsed).filter((key) =>
      INTERNAL_FIELDS.includes(key),
    );
    expect(leaked).toEqual([]);
    expect(Object.keys(parsed).sort()).toEqual(
      [
        "id",
        "slug",
        "name",
        "description",
        "productType",
        "purchaseMode",
        "category",
        "images",
        "sizes",
        "variants",
      ].sort(),
    );
  });

  test("publicProductSchema keeps the contract shape of a size", () => {
    const [size] = publicProductSchema.parse(leakyProduct()).sizes;
    expect(size).toEqual({
      id: sizeId,
      label: "12 x 16 in",
      attributes: { shape: "Circle" },
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
      currency: "USD",
    });
  });

  test("publicProductSchema strips the category's id and active flag", () => {
    expect(publicProductSchema.parse(leakyProduct()).category).toEqual({
      slug: "canvas-wall-art",
      name: "Canvas & Wall Art",
    });
  });

  test("publicProductSchema does not carry templates", () => {
    const parsed = publicProductSchema.parse({
      ...leakyProduct(),
      templates: [leakyTemplate()],
    });
    expect(parsed).not.toHaveProperty("templates");
  });

  test("a size without attributes gets an empty object", () => {
    const { attributes, ...withoutAttributes } = leakySize();
    void attributes;
    const parsed = publicProductSchema.parse({
      ...leakyProduct(),
      sizes: [withoutAttributes],
    });
    expect(parsed.sizes[0]?.attributes).toEqual({});
  });

  test("a multi-entry attributes map passes through unchanged", () => {
    const attributes = { shape: "Circle", pack: "3" };
    const parsed = publicProductSchema.parse({
      ...leakyProduct(),
      sizes: [{ ...leakySize(), attributes }],
    });
    expect(parsed.sizes[0]?.attributes).toEqual(attributes);
  });

  test("an empty attributes map stays empty", () => {
    const parsed = publicProductSchema.parse({
      ...leakyProduct(),
      sizes: [{ ...leakySize(), attributes: {} }],
    });
    expect(parsed.sizes[0]?.attributes).toEqual({});
  });

  test.each([
    ["a numeric attribute value", { pack: 3 }],
    ["a nested attribute value", { pack: { a: "1" } }],
    ["a null attribute value", { pack: null }],
  ])("rejects %s", (_label, attributes) => {
    expect(
      publicProductSchema.safeParse({
        ...leakyProduct(),
        sizes: [{ ...leakySize(), attributes }],
      }).success,
    ).toBe(false);
  });

  test.each([
    ["a fractional price", { priceUsdCents: 49.5 }],
    ["a zero price", { priceUsdCents: 0 }],
    ["a negative price", { priceUsdCents: -1 }],
    ["a string price", { priceUsdCents: "4900" }],
    ["a non-USD currency", { currency: "INR" }],
    ["a missing currency", { currency: undefined }],
  ])("rejects %s on a size", (_label, override) => {
    expect(
      publicProductSchema.safeParse({
        ...leakyProduct(),
        sizes: [{ ...leakySize(), ...override }],
      }).success,
    ).toBe(false);
  });

  test("publicProductDetailSchema adds templates and strips their internals", () => {
    const parsed = publicProductDetailSchema.parse({
      ...leakyProduct(),
      templates: [leakyTemplate()],
    });
    expect(parsed.templates).toEqual([
      {
        id: templateId,
        sizeId: null,
        variantLabel: "Wall canvas",
        templateImageUrl:
          "https://storage.invalid/product-images/templates/a.png",
        printArea: { x: 0, y: 0, width: 1200, height: 1600 },
        bleedPx: 30,
        edgeMode: "wrap",
        thicknessMm: 38,
        material: "canvas",
      },
    ]);
    const leaked = allKeys(parsed).filter((key) =>
      INTERNAL_FIELDS.includes(key),
    );
    expect(leaked).toEqual([]);
  });

  test.each([
    ["a bad edge mode", { edgeMode: "stretch" }],
    [
      "a zero-width print area",
      { printArea: { x: 0, y: 0, width: 0, height: 5 } },
    ],
    ["a negative bleed", { bleedPx: -1 }],
  ])("publicProductDetailSchema rejects %s", (_label, override) => {
    expect(
      publicProductDetailSchema.safeParse({
        ...leakyProduct(),
        templates: [{ ...leakyTemplate(), ...override }],
      }).success,
    ).toBe(false);
  });

  test("publicCategorySchema keeps only the contract fields", () => {
    const parsed = publicCategorySchema.parse({
      slug: "canvas-wall-art",
      name: "Canvas & Wall Art",
      description: "Wall pieces",
      id: "44444444-4444-4444-8444-444444444444",
      active: true,
      sortOrder: 1,
      createdAt: new Date(),
      products: [
        {
          slug: "sample-canvas",
          name: "Sample canvas",
          purchaseMode: "buy",
          imageUrl: null,
          fromPriceUsdCents: 4900,
          currency: "USD",
          id: productId,
          active: true,
          imageKeys: ["x"],
        },
      ],
    });
    expect(parsed).toEqual({
      slug: "canvas-wall-art",
      name: "Canvas & Wall Art",
      description: "Wall pieces",
      products: [
        {
          slug: "sample-canvas",
          name: "Sample canvas",
          purchaseMode: "buy",
          imageUrl: null,
          fromPriceUsdCents: 4900,
          currency: "USD",
        },
      ],
    });
  });

  test("publicCategorySchema rejects a product summary without a price", () => {
    expect(
      publicCategorySchema.safeParse({
        slug: "canvas-wall-art",
        name: "n",
        description: "",
        products: [
          {
            slug: "a",
            name: "A",
            purchaseMode: "buy",
            imageUrl: null,
            currency: "USD",
          },
        ],
      }).success,
    ).toBe(false);
  });

  test("response wrappers use the contract's top-level keys", () => {
    expect(publicCategoriesResponseSchema.parse({ categories: [] })).toEqual({
      categories: [],
    });
    expect(publicProductsResponseSchema.parse({ products: [] })).toEqual({
      products: [],
    });
    expect(
      publicProductsResponseSchema.parse({
        products: [leakyProduct()],
        total: 1,
      }),
    ).not.toHaveProperty("total");
  });
});

describe("purchase mode", () => {
  const summary = (over: Record<string, unknown>) => ({
    slug: "a",
    name: "A",
    purchaseMode: "buy",
    imageUrl: null,
    fromPriceUsdCents: 4900,
    currency: "USD",
    ...over,
  });

  test.each(["buy", "quote"])("accepts %s", (mode) => {
    expect(purchaseModeSchema.parse(mode)).toBe(mode);
  });

  test.each(["rent", "Buy", "", null, undefined, 1])("rejects %j", (mode) => {
    expect(purchaseModeSchema.safeParse(mode).success).toBe(false);
  });

  test.each([
    ["missing", undefined],
    ["unknown", "rent"],
  ])("a product with a %s purchaseMode is rejected", (_label, mode) => {
    expect(
      publicProductSchema.safeParse({ ...leakyProduct(), purchaseMode: mode })
        .success,
    ).toBe(false);
  });

  test("a quote product with no sizes passes, in the list and detail shapes", () => {
    const quote = { ...leakyProduct(), purchaseMode: "quote", sizes: [] };
    expect(publicProductSchema.parse(quote)).toMatchObject({
      purchaseMode: "quote",
      sizes: [],
    });
    expect(
      publicProductDetailSchema.parse({ ...quote, templates: [] }),
    ).toMatchObject({ purchaseMode: "quote", sizes: [], templates: [] });
  });

  test("a quote product that carries a size is rejected, in both shapes", () => {
    const quote = { ...leakyProduct(), purchaseMode: "quote" };
    expect(publicProductSchema.safeParse(quote).success).toBe(false);
    expect(
      publicProductDetailSchema.safeParse({ ...quote, templates: [] }).success,
    ).toBe(false);
  });

  test("a buy summary needs a price; a quote summary has a null price", () => {
    expect(publicProductSummarySchema.parse(summary({}))).toMatchObject({
      purchaseMode: "buy",
      fromPriceUsdCents: 4900,
    });
    expect(
      publicProductSummarySchema.parse(
        summary({ purchaseMode: "quote", fromPriceUsdCents: null }),
      ),
    ).toMatchObject({ purchaseMode: "quote", fromPriceUsdCents: null });
    expect(
      publicProductSummarySchema.safeParse(summary({ fromPriceUsdCents: null }))
        .success,
    ).toBe(false);
    expect(
      publicProductSummarySchema.safeParse(summary({ purchaseMode: "quote" }))
        .success,
    ).toBe(false);
    expect(
      publicProductSummarySchema.safeParse(summary({ purchaseMode: undefined }))
        .success,
    ).toBe(false);
  });

  test("a category accepts a quote product summary with a null price", () => {
    expect(
      publicCategorySchema.parse({
        slug: "personalized-gifts",
        name: "Personalized Gifts",
        description: "",
        products: [summary({ purchaseMode: "quote", fromPriceUsdCents: null })],
      }).products,
    ).toEqual([summary({ purchaseMode: "quote", fromPriceUsdCents: null })]);
  });
});

// Public compare-at fields are absent, never null: a storefront that sees the
// key at all may show the crossed-out price.
describe("public compare-at fields", () => {
  const size = (over: Record<string, unknown>) => ({
    ...leakySize(),
    ...over,
  });
  const summary = (over: Record<string, unknown>) => ({
    slug: "a",
    name: "A",
    purchaseMode: "buy",
    imageUrl: null,
    fromPriceUsdCents: 4900,
    currency: "USD",
    ...over,
  });

  test("a size may omit both fields", () => {
    const parsed = publicSizeSchema.parse(size({}));
    expect(Object.keys(parsed)).not.toContain("compareAtUsdCents");
    expect(Object.keys(parsed)).not.toContain("discountPercent");
  });

  test("a size may carry both fields together", () => {
    expect(
      publicSizeSchema.parse(
        size({ compareAtUsdCents: 9800, discountPercent: 50 }),
      ),
    ).toMatchObject({ compareAtUsdCents: 9800, discountPercent: 50 });
  });

  test.each([
    ["null instead of absent", { compareAtUsdCents: null }],
    ["only the compare-at", { compareAtUsdCents: 9800 }],
    ["only the discount", { discountPercent: 50 }],
    [
      "a compare-at equal to the price",
      { compareAtUsdCents: 4900, discountPercent: 0 },
    ],
    [
      "a compare-at below the price",
      { compareAtUsdCents: 4800, discountPercent: 0 },
    ],
    [
      "a discount that does not match",
      { compareAtUsdCents: 9800, discountPercent: 70 },
    ],
    ["a discount of 100", { compareAtUsdCents: 9800, discountPercent: 100 }],
  ])("a size with %s is rejected", (_label, over) => {
    expect(publicSizeSchema.safeParse(size(over)).success).toBe(false);
  });

  test("a summary may omit or carry both from-fields", () => {
    const bare = publicProductSummarySchema.parse(summary({}));
    expect(Object.keys(bare)).not.toContain("fromCompareAtUsdCents");
    expect(
      publicProductSummarySchema.parse(
        summary({ fromCompareAtUsdCents: 9800, fromDiscountPercent: 50 }),
      ),
    ).toMatchObject({ fromCompareAtUsdCents: 9800, fromDiscountPercent: 50 });
  });

  test.each([
    ["only the compare-at", { fromCompareAtUsdCents: 9800 }],
    ["only the discount", { fromDiscountPercent: 50 }],
    ["a null compare-at", { fromCompareAtUsdCents: null }],
    [
      "a compare-at at or below the price",
      { fromCompareAtUsdCents: 4900, fromDiscountPercent: 0 },
    ],
    [
      "compare-at fields on a quote product",
      {
        purchaseMode: "quote",
        fromPriceUsdCents: null,
        fromCompareAtUsdCents: 9800,
        fromDiscountPercent: 50,
      },
    ],
  ])("a summary with %s is rejected", (_label, over) => {
    expect(publicProductSummarySchema.safeParse(summary(over)).success).toBe(
      false,
    );
  });
});
