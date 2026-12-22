import { describe, expect, test, vi } from "vitest";

import {
  buildPublicCategories,
  buildPublicProducts,
  type CategoryRow,
  type PriceRow,
  type ProductRow,
  type SizeRow,
  type TemplateRow,
} from "./public-catalog-shape";

const ids = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const imageUrl = vi.fn(
  (key: string) => `https://storage.invalid/public/product-images/${key}`,
);

const category = (over: Partial<CategoryRow> = {}): CategoryRow => ({
  id: ids(1),
  slug: "canvas-wall-art",
  name: "Canvas & Wall Art",
  description: "Wall pieces",
  sortOrder: 1,
  active: true,
  ...over,
});

const product = (over: Partial<ProductRow> = {}): ProductRow => ({
  id: ids(10),
  categoryId: ids(1),
  slug: "sample-canvas",
  name: "Sample canvas",
  description: "Synthetic",
  productType: "canvas",
  purchaseMode: "buy",
  imageKeys: [],
  active: true,
  sortOrder: 0,
  compareAtEnabled: false,
  ...over,
});

const size = (over: Partial<SizeRow> = {}): SizeRow => ({
  id: ids(100),
  productId: ids(10),
  label: "12 x 16 in",
  widthIn: 12,
  heightIn: 16,
  priceUsdCents: 4900,
  compareAtPriceUsdCents: null,
  currency: "USD",
  attributes: {},
  active: true,
  sortOrder: 0,
  ...over,
});

const template = (over: Partial<TemplateRow> = {}): TemplateRow => ({
  id: ids(200),
  productId: ids(10),
  productSizeId: null,
  variantLabel: "Wall canvas",
  templateImageKey: "templates/p/a.png",
  printArea: { x: 0, y: 0, width: 1200, height: 1600 },
  bleedPx: 30,
  edgeMode: "wrap",
  thicknessMm: 38,
  material: "canvas",
  active: true,
  sortOrder: 0,
  ...over,
});

function build(rows: {
  categories?: CategoryRow[];
  products?: ProductRow[];
  sizes?: SizeRow[];
  templates?: TemplateRow[];
}) {
  return buildPublicProducts(
    {
      categories: rows.categories ?? [category()],
      products: rows.products ?? [product()],
      sizes: rows.sizes ?? [size()],
      templates: rows.templates ?? [],
    },
    imageUrl,
  );
}

describe("buildPublicProducts", () => {
  test("hides inactive products, products in inactive categories and archived sizes", () => {
    const products = build({
      categories: [
        category(),
        category({
          id: ids(2),
          slug: "home-lifestyle",
          name: "H",
          active: false,
        }),
      ],
      products: [
        product(),
        product({ id: ids(11), slug: "archived", active: false }),
        product({
          id: ids(12),
          slug: "in-archived-category",
          categoryId: ids(2),
        }),
        product({ id: ids(13), slug: "no-category", categoryId: ids(99) }),
      ],
      sizes: [
        size(),
        size({ id: ids(101), label: "Archived", active: false }),
        size({ id: ids(102), productId: ids(11), label: "x" }),
        size({ id: ids(103), productId: ids(12), label: "x" }),
        size({ id: ids(104), productId: ids(13), label: "x" }),
      ],
    });
    expect(products.map((p) => p.slug)).toEqual(["sample-canvas"]);
    expect(products[0]?.sizes.map((s) => s.label)).toEqual(["12 x 16 in"]);
  });

  test("omits a product that has no active size, since it has no price", () => {
    const products = build({
      sizes: [size({ active: false })],
    });
    expect(products).toEqual([]);
  });

  test("lists a quote product with sizes [] and keeps its size-less templates", () => {
    const products = build({
      products: [product({ purchaseMode: "quote", slug: "statue" })],
      sizes: [],
      templates: [template()],
    });
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({
      slug: "statue",
      purchaseMode: "quote",
      sizes: [],
    });
    expect(products[0]?.variants.map((v) => v.label)).toEqual(["Wall canvas"]);
    expect(products[0]?.templates.map((t) => t.variantLabel)).toEqual([
      "Wall canvas",
    ]);
  });

  test("never exposes a size or a sized template on a quote product", () => {
    const products = build({
      products: [product({ purchaseMode: "quote" })],
      sizes: [size()],
      templates: [template({ productSizeId: ids(100) })],
    });
    expect(products[0]?.sizes).toEqual([]);
    expect(products[0]?.templates).toEqual([]);
    expect(products[0]?.variants).toEqual([]);
  });

  test("returns purchaseMode buy for a buy product", () => {
    expect(build({})[0]?.purchaseMode).toBe("buy");
  });

  test("hides an inactive quote product and one in an inactive category", () => {
    const products = build({
      categories: [
        category(),
        category({ id: ids(2), slug: "home-lifestyle", active: false }),
      ],
      products: [
        product({ purchaseMode: "quote", active: false }),
        product({
          id: ids(11),
          slug: "q2",
          purchaseMode: "quote",
          categoryId: ids(2),
        }),
      ],
      sizes: [],
    });
    expect(products).toEqual([]);
  });

  test("with onInvalidProduct, skips a corrupt quote product", () => {
    const onInvalidProduct = vi.fn();
    const products = buildPublicProducts(
      {
        categories: [category()],
        products: [
          product({ purchaseMode: "quote" }),
          product({
            id: ids(11),
            slug: "good",
            purchaseMode: "quote",
            sortOrder: 1,
          }),
        ],
        sizes: [],
        templates: [template({ printArea: { x: 0 } })],
      },
      imageUrl,
      { onInvalidProduct },
    );
    expect(products.map((p) => p.slug)).toEqual(["good"]);
    expect(onInvalidProduct.mock.calls).toEqual([[ids(10)]]);
  });

  test("orders sizes by sortOrder then id, whatever the input order", () => {
    const products = build({
      sizes: [
        size({ id: ids(103), label: "c", sortOrder: 2 }),
        size({ id: ids(102), label: "b", sortOrder: 1 }),
        size({ id: ids(101), label: "a", sortOrder: 1 }),
        size({ id: ids(100), label: "z", sortOrder: 0 }),
      ],
    });
    expect(products[0]?.sizes.map((s) => s.label)).toEqual([
      "z",
      "a",
      "b",
      "c",
    ]);
  });

  test("orders products by category order, then sortOrder, then id", () => {
    const products = build({
      categories: [
        category({
          id: ids(2),
          slug: "home-lifestyle",
          name: "H",
          sortOrder: 3,
        }),
        category({ id: ids(1), sortOrder: 1 }),
      ],
      products: [
        product({
          id: ids(12),
          slug: "h-first",
          categoryId: ids(2),
          sortOrder: 0,
        }),
        product({
          id: ids(11),
          slug: "c-second",
          categoryId: ids(1),
          sortOrder: 2,
        }),
        product({
          id: ids(10),
          slug: "c-first",
          categoryId: ids(1),
          sortOrder: 1,
        }),
      ],
      sizes: [
        size({ id: ids(101), productId: ids(10), label: "a" }),
        size({ id: ids(102), productId: ids(11), label: "a" }),
        size({ id: ids(103), productId: ids(12), label: "a" }),
      ],
    });
    expect(products.map((p) => p.slug)).toEqual([
      "c-first",
      "c-second",
      "h-first",
    ]);
  });

  test("always exposes attributes, empty when the size has none", () => {
    const [p] = build({
      sizes: [
        size({ attributes: {} }),
        size({ id: ids(101), label: "Round", attributes: { shape: "Circle" } }),
      ],
    });
    expect(p?.sizes.map((s) => s.attributes)).toEqual([
      {},
      { shape: "Circle" },
    ]);
  });

  test("passes the database price through as integer cents in USD", () => {
    const [p] = build({ sizes: [size({ priceUsdCents: 12345 })] });
    expect(p?.sizes[0]).toMatchObject({
      priceUsdCents: 12345,
      currency: "USD",
    });
  });

  test("builds image URLs through the storage builder and never exposes keys", () => {
    imageUrl.mockClear();
    const [p] = build({
      products: [
        product({ imageKeys: ["products/a/1.webp", "products/a/2.webp"] }),
      ],
    });
    expect(p?.images).toEqual([
      {
        url: "https://storage.invalid/public/product-images/products/a/1.webp",
        alt: "Sample canvas",
      },
      {
        url: "https://storage.invalid/public/product-images/products/a/2.webp",
        alt: "Sample canvas",
      },
    ]);
    expect(imageUrl).toHaveBeenCalledWith("products/a/1.webp");
    expect(JSON.stringify(p)).not.toContain('"products/a/1.webp"');
  });

  test("derives one variant per active template, in template order", () => {
    const [p] = build({
      sizes: [size({ id: ids(100) })],
      templates: [
        template({
          id: ids(202),
          variantLabel: "Gallery wrap",
          sortOrder: 2,
          thicknessMm: 38,
          material: null,
        }),
        template({
          id: ids(201),
          variantLabel: "Wall canvas",
          sortOrder: 1,
          productSizeId: ids(100),
          thicknessMm: null,
          material: "canvas",
        }),
      ],
    });
    expect(p?.variants).toEqual([
      {
        label: "Wall canvas",
        thicknessMm: null,
        material: "canvas",
        sizeId: ids(100),
      },
      { label: "Gallery wrap", thicknessMm: 38, material: null, sizeId: null },
    ]);
  });

  test("every template's variantLabel and sizeId match one variant", () => {
    const [p] = build({
      sizes: [size({ id: ids(100) })],
      templates: [
        template({ id: ids(201), variantLabel: "A" }),
        template({ id: ids(202), variantLabel: "A", productSizeId: ids(100) }),
      ],
    });
    for (const t of p?.templates ?? []) {
      expect(
        p?.variants.filter(
          (v) => v.label === t.variantLabel && v.sizeId === t.sizeId,
        ),
      ).toHaveLength(1);
    }
  });

  test("returns template fields with a public image URL", () => {
    const [p] = build({ templates: [template()] });
    expect(p?.templates).toEqual([
      {
        id: ids(200),
        sizeId: null,
        variantLabel: "Wall canvas",
        templateImageUrl:
          "https://storage.invalid/public/product-images/templates/p/a.png",
        printArea: { x: 0, y: 0, width: 1200, height: 1600 },
        bleedPx: 30,
        edgeMode: "wrap",
        thicknessMm: 38,
        material: "canvas",
      },
    ]);
  });

  test("reports an unset edge mode as none", () => {
    const [p] = build({ templates: [template({ edgeMode: null })] });
    expect(p?.templates[0]?.edgeMode).toBe("none");
  });

  test("drops archived templates and templates tied to an archived size", () => {
    const [p] = build({
      sizes: [
        size({ id: ids(100) }),
        size({ id: ids(101), label: "Old", active: false }),
      ],
      templates: [
        template({ id: ids(201), variantLabel: "Keep" }),
        template({ id: ids(202), variantLabel: "Archived", active: false }),
        template({
          id: ids(203),
          variantLabel: "OnArchivedSize",
          productSizeId: ids(101),
        }),
        template({
          id: ids(204),
          variantLabel: "OnOtherProductSize",
          productSizeId: ids(999),
        }),
      ],
    });
    expect(p?.templates.map((t) => t.variantLabel)).toEqual(["Keep"]);
    expect(p?.variants.map((v) => v.label)).toEqual(["Keep"]);
  });

  test("never attaches another product's templates", () => {
    const products = build({
      products: [product(), product({ id: ids(11), slug: "other" })],
      sizes: [size(), size({ id: ids(101), productId: ids(11), label: "x" })],
      templates: [template({ productId: ids(11), variantLabel: "Other's" })],
    });
    expect(products.find((p) => p.slug === "sample-canvas")?.templates).toEqual(
      [],
    );
    expect(products.find((p) => p.slug === "other")?.templates).toHaveLength(1);
  });

  test("fails on a print area that is not valid rather than guessing", () => {
    expect(() => build({ templates: [template({ printArea: {} })] })).toThrow();
  });

  type Broken = {
    products?: ProductRow[];
    sizes?: SizeRow[];
    templates?: TemplateRow[];
  };
  test.each<[string, Broken]>([
    ["an invalid print area", { templates: [template({ printArea: {} })] }],
    ["a non-string attribute", { sizes: [size({ attributes: { pack: 3 } })] }],
    ["an unusable image key", { products: [product({ imageKeys: ["BAD"] })] }],
  ])(
    "with onInvalidProduct, skips a product with %s and keeps the rest",
    (_label, broken) => {
      const onInvalidProduct = vi.fn();
      const url = (key: string) => {
        if (key === "BAD") throw new Error("unusable key");
        return imageUrl(key);
      };
      const good = product({ id: ids(11), slug: "good", sortOrder: 1 });
      const goodSize = size({ id: ids(150), productId: ids(11), label: "g" });
      const rows = {
        categories: [category()],
        products: [...(broken.products ?? [product()]), good],
        sizes: [...(broken.sizes ?? [size()]), goodSize],
        templates: broken.templates ?? [],
      };
      const products = buildPublicProducts(rows, url, { onInvalidProduct });
      expect(products.map((p) => p.slug)).toEqual(["good"]);
      expect(onInvalidProduct).toHaveBeenCalledExactlyOnceWith(ids(10));
      // Without the callback the same rows still fail the whole build.
      expect(() => buildPublicProducts(rows, url)).toThrow();
    },
  );

  test("never leaks internal fields", () => {
    const [p] = build({
      products: [product({ imageKeys: ["products/a.webp"] })],
      templates: [template()],
    });
    const text = JSON.stringify(p);
    for (const field of [
      "active",
      "sortOrder",
      "createdAt",
      "updatedAt",
      "imageKeys",
      "templateImageKey",
    ]) {
      expect(text).not.toContain(`"${field}"`);
    }
  });
});

const price = (
  productId: string,
  cents: number,
  compareAtCents: number | null = null,
): PriceRow => ({
  productId,
  fromPriceUsdCents: cents,
  fromCompareAtUsdCents: compareAtCents,
});

describe("buildPublicCategories", () => {
  test("uses each product's own lowest price row, in USD", () => {
    const categories = buildPublicCategories(
      {
        categories: [category()],
        products: [
          product(),
          product({ id: ids(11), slug: "other", name: "Other", sortOrder: 1 }),
        ],
        prices: [price(ids(11), 100), price(ids(10), 3900)],
      },
      imageUrl,
    );
    expect(
      categories[0]?.products.map((p) => [
        p.slug,
        p.fromPriceUsdCents,
        p.currency,
      ]),
    ).toEqual([
      ["sample-canvas", 3900, "USD"],
      ["other", 100, "USD"],
    ]);
  });

  test("omits a product with no price row, an inactive product and one in an inactive category", () => {
    const categories = buildPublicCategories(
      {
        categories: [
          category(),
          category({ id: ids(2), slug: "home-lifestyle", active: false }),
        ],
        products: [
          product(),
          product({ id: ids(11), slug: "no-price" }),
          product({ id: ids(12), slug: "archived", active: false }),
          product({ id: ids(13), slug: "archived-cat", categoryId: ids(2) }),
        ],
        prices: [
          price(ids(10), 4900),
          price(ids(12), 100),
          price(ids(13), 100),
        ],
      },
      imageUrl,
    );
    expect(categories.map((c) => c.slug)).toEqual(["canvas-wall-art"]);
    expect(categories[0]?.products.map((p) => p.slug)).toEqual([
      "sample-canvas",
    ]);
  });

  test("lists a quote product with a null price and its purchase mode", () => {
    const [first] = buildPublicCategories(
      {
        categories: [category()],
        products: [
          product({
            purchaseMode: "quote",
            slug: "statue",
            name: "Statue",
            imageKeys: ["products/s.webp"],
          }),
          product({
            id: ids(11),
            slug: "canvas",
            name: "Canvas",
            sortOrder: 1,
          }),
          product({ id: ids(12), slug: "unpriced", sortOrder: 2 }),
        ],
        prices: [price(ids(11), 2500)],
      },
      imageUrl,
    );
    expect(first?.products).toEqual([
      {
        slug: "statue",
        name: "Statue",
        purchaseMode: "quote",
        imageUrl:
          "https://storage.invalid/public/product-images/products/s.webp",
        fromPriceUsdCents: null,
        currency: "USD",
      },
      {
        slug: "canvas",
        name: "Canvas",
        purchaseMode: "buy",
        imageUrl: null,
        fromPriceUsdCents: 2500,
        currency: "USD",
      },
    ]);
  });

  test("ignores a stray price row for a quote product", () => {
    const [first] = buildPublicCategories(
      {
        categories: [category()],
        products: [product({ purchaseMode: "quote" })],
        prices: [price(ids(10), 4900)],
      },
      imageUrl,
    );
    expect(first?.products[0]).toMatchObject({
      purchaseMode: "quote",
      fromPriceUsdCents: null,
    });
  });

  test("builds the summary image from the first key only, through the URL builder", () => {
    const url = vi.fn((key: string) => `https://storage.invalid/${key}`);
    const [first] = buildPublicCategories(
      {
        categories: [category()],
        products: [product({ imageKeys: ["products/a.webp", "products/b"] })],
        prices: [price(ids(10), 4900)],
      },
      url,
    );
    expect(first?.products[0]?.imageUrl).toBe(
      "https://storage.invalid/products/a.webp",
    );
    expect(url).toHaveBeenCalledExactlyOnceWith("products/a.webp");
  });

  test("with onInvalidProduct, skips a product whose summary cannot be built", () => {
    const onInvalidProduct = vi.fn();
    const url = (key: string) => {
      if (key === "BAD") throw new Error("unusable key");
      return `https://storage.invalid/${key}`;
    };
    const rows = {
      categories: [category()],
      products: [
        product({ imageKeys: ["BAD"] }),
        product({ id: ids(11), slug: "bad-price", sortOrder: 1 }),
        product({ id: ids(12), slug: "good", sortOrder: 2 }),
      ],
      prices: [price(ids(10), 4900), price(ids(11), 0), price(ids(12), 1500)],
    };
    const [first] = buildPublicCategories(rows, url, { onInvalidProduct });
    expect(first?.products.map((p) => p.slug)).toEqual(["good"]);
    expect(onInvalidProduct.mock.calls).toEqual([[ids(10)], [ids(11)]]);
    expect(() => buildPublicCategories(rows, url)).toThrow();
  });

  test("lists categories in sort order with their products and image", () => {
    const categories = buildPublicCategories(
      {
        categories: [
          category({
            id: ids(2),
            slug: "home-lifestyle",
            name: "Home",
            sortOrder: 3,
          }),
          category({ id: ids(1), sortOrder: 1 }),
          category({
            id: ids(3),
            slug: "personalized-gifts",
            name: "Gifts",
            sortOrder: 4,
          }),
          category({
            id: ids(4),
            slug: "posters-framed-prints",
            name: "Archived",
            sortOrder: 2,
            active: false,
          }),
        ],
        products: [
          product({ imageKeys: ["products/a.webp"] }),
          product({ id: ids(11), slug: "mug", categoryId: ids(2) }),
        ],
        prices: [price(ids(10), 4900), price(ids(11), 1500)],
      },
      imageUrl,
    );
    expect(categories.map((c) => c.slug)).toEqual([
      "canvas-wall-art",
      "home-lifestyle",
      "personalized-gifts",
    ]);
    expect(categories[0]?.products).toEqual([
      {
        slug: "sample-canvas",
        name: "Sample canvas",
        purchaseMode: "buy",
        imageUrl:
          "https://storage.invalid/public/product-images/products/a.webp",
        fromPriceUsdCents: 4900,
        currency: "USD",
      },
    ]);
    expect(categories[1]?.products[0]).toMatchObject({
      slug: "mug",
      imageUrl: null,
      fromPriceUsdCents: 1500,
    });
    expect(categories[2]?.products).toEqual([]);
  });
});

// The customer pays priceUsdCents. compareAtUsdCents is a crossed-out
// reference price, shown only when the admin switched it on for the product
// AND the size has one. discountPercent is always calculated, never stored.
describe("compare-at price", () => {
  const enabled = (over: Partial<ProductRow> = {}) =>
    product({ compareAtEnabled: true, ...over });

  test("shows the compare-at price and the discount on an enabled product", () => {
    const [p] = build({
      products: [enabled()],
      sizes: [size({ priceUsdCents: 4900, compareAtPriceUsdCents: 9800 })],
    });
    expect(p?.sizes[0]).toMatchObject({
      priceUsdCents: 4900,
      compareAtUsdCents: 9800,
      discountPercent: 50,
    });
  });

  test.each<[number, number, number]>([
    [10000, 6600, 34],
    [10000, 8700, 13],
    [10000, 3333, 66],
    [10000, 5000, 50],
    [1_000_000, 999_999, 0],
    [1_000_000, 1, 99],
    [3, 2, 33],
  ])(
    "a compare-at of %i and a price of %i give %i percent",
    (compareAtPriceUsdCents, priceUsdCents, discountPercent) => {
      const [p] = build({
        products: [enabled()],
        sizes: [size({ priceUsdCents, compareAtPriceUsdCents })],
      });
      expect(p?.sizes[0]?.discountPercent).toBe(discountPercent);
    },
  );

  test.each<[string, boolean, number | null]>([
    ["the product has it switched off", false, 9800],
    ["the size has no compare-at price", true, null],
    ["both", false, null],
  ])(
    "leaves both fields absent, not null, when %s",
    (_label, compareAtEnabled, compareAtPriceUsdCents) => {
      const [p] = build({
        products: [product({ compareAtEnabled })],
        sizes: [size({ compareAtPriceUsdCents })],
      });
      const [first] = p?.sizes ?? [];
      expect(first).toBeDefined();
      expect(Object.keys(first ?? {})).not.toContain("compareAtUsdCents");
      expect(Object.keys(first ?? {})).not.toContain("discountPercent");
      expect(JSON.stringify(p)).not.toContain("compareAt");
      expect(JSON.stringify(p)).not.toContain("discountPercent");
    },
  );

  test("never exposes compareAtEnabled itself", () => {
    const [p] = build({
      products: [enabled()],
      sizes: [size({ compareAtPriceUsdCents: 9800 })],
    });
    expect(JSON.stringify(p)).not.toContain("compareAtEnabled");
  });

  test("decides per size, so one size may show it and another may not", () => {
    const [p] = build({
      products: [enabled()],
      sizes: [
        size({ id: ids(100), label: "A", compareAtPriceUsdCents: 9800 }),
        size({ id: ids(101), label: "B", compareAtPriceUsdCents: null }),
      ],
    });
    expect(p?.sizes.map((s) => "compareAtUsdCents" in s)).toEqual([
      true,
      false,
    ]);
  });

  test("skips a product whose compare-at is not above its price", () => {
    const onInvalidProduct = vi.fn();
    const rows = {
      categories: [category()],
      products: [
        enabled(),
        enabled({ id: ids(11), slug: "good", sortOrder: 1 }),
      ],
      sizes: [
        size({ priceUsdCents: 4900, compareAtPriceUsdCents: 4900 }),
        size({
          id: ids(150),
          productId: ids(11),
          label: "g",
          compareAtPriceUsdCents: 9800,
        }),
      ],
      templates: [],
    };
    const products = buildPublicProducts(rows, imageUrl, { onInvalidProduct });
    expect(products.map((p) => p.slug)).toEqual(["good"]);
    expect(onInvalidProduct).toHaveBeenCalledExactlyOnceWith(ids(10));
  });

  describe("the category summary from-price block", () => {
    const summary = (
      compareAtEnabled: boolean,
      fromCompareAtUsdCents: number | null,
    ) =>
      buildPublicCategories(
        {
          categories: [category()],
          products: [product({ compareAtEnabled })],
          prices: [price(ids(10), 4900, fromCompareAtUsdCents)],
        },
        imageUrl,
      )[0]?.products[0];

    test("carries the compare-at and discount of the lowest-priced size", () => {
      expect(summary(true, 9800)).toEqual({
        slug: "sample-canvas",
        name: "Sample canvas",
        purchaseMode: "buy",
        imageUrl: null,
        fromPriceUsdCents: 4900,
        fromCompareAtUsdCents: 9800,
        fromDiscountPercent: 50,
        currency: "USD",
      });
    });

    test.each<[string, boolean, number | null]>([
      ["it is switched off", false, 9800],
      ["the cheapest size has no compare-at", true, null],
    ])("leaves both fields absent when %s", (_label, on, compareAt) => {
      expect(Object.keys(summary(on, compareAt) ?? {}).sort()).toEqual([
        "currency",
        "fromPriceUsdCents",
        "imageUrl",
        "name",
        "purchaseMode",
        "slug",
      ]);
    });

    test("a quote product never carries compare-at fields", () => {
      const [first] = buildPublicCategories(
        {
          categories: [category()],
          products: [enabled({ purchaseMode: "quote" })],
          prices: [price(ids(10), 4900, 9800)],
        },
        imageUrl,
      );
      expect(first?.products[0]).toMatchObject({ fromPriceUsdCents: null });
      expect(JSON.stringify(first)).not.toContain("compareAt");
    });
  });
});
