import { describe, expect, test, vi } from "vitest";

import {
  buildPublicCategories,
  buildPublicProducts,
  lowestPriceUsdCents,
  type CategoryRow,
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
  imageKeys: [],
  active: true,
  sortOrder: 0,
  ...over,
});

const size = (over: Partial<SizeRow> = {}): SizeRow => ({
  id: ids(100),
  productId: ids(10),
  label: "12 x 16 in",
  widthIn: 12,
  heightIn: 16,
  priceUsdCents: 4900,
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

describe("lowestPriceUsdCents", () => {
  test("returns the lowest price among the sizes", () => {
    expect(
      lowestPriceUsdCents([
        { priceUsdCents: 12900 },
        { priceUsdCents: 2900 },
        { priceUsdCents: 4900 },
      ]),
    ).toBe(2900);
  });

  test("returns the only price for one size", () => {
    expect(lowestPriceUsdCents([{ priceUsdCents: 1 }])).toBe(1);
  });

  test("returns null when there are no sizes", () => {
    expect(lowestPriceUsdCents([])).toBeNull();
  });
});

describe("fromPriceUsdCents", () => {
  test("is the lowest active size price, ignoring archived sizes", () => {
    const products = build({
      sizes: [
        size({ id: ids(101), label: "A", priceUsdCents: 9900 }),
        size({ id: ids(102), label: "B", priceUsdCents: 3900 }),
        size({
          id: ids(103),
          label: "Archived",
          priceUsdCents: 100,
          active: false,
        }),
      ],
    });
    const [summary] =
      buildPublicCategories([category()], products)[0]?.products ?? [];
    expect(summary?.fromPriceUsdCents).toBe(3900);
    expect(summary?.currency).toBe("USD");
  });

  test("is not influenced by sizes of other products", () => {
    const products = build({
      products: [
        product(),
        product({ id: ids(11), slug: "other", name: "Other" }),
      ],
      sizes: [
        size({ id: ids(101), priceUsdCents: 5000 }),
        size({
          id: ids(102),
          productId: ids(11),
          label: "x",
          priceUsdCents: 100,
        }),
      ],
    });
    const summaries = buildPublicCategories([category()], products)[0]
      ?.products;
    expect(summaries?.map((p) => [p.slug, p.fromPriceUsdCents])).toEqual([
      ["sample-canvas", 5000],
      ["other", 100],
    ]);
  });
});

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

describe("buildPublicCategories", () => {
  test("lists categories in sort order with their products and image", () => {
    const products = build({
      categories: [
        category({
          id: ids(2),
          slug: "home-lifestyle",
          name: "Home",
          sortOrder: 3,
        }),
        category({ id: ids(1), sortOrder: 1 }),
      ],
      products: [
        product({ imageKeys: ["products/a.webp"] }),
        product({ id: ids(11), slug: "mug", categoryId: ids(2) }),
      ],
      sizes: [
        size(),
        size({
          id: ids(101),
          productId: ids(11),
          label: "m",
          priceUsdCents: 1500,
        }),
      ],
    });
    const categories = buildPublicCategories(
      [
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
      products,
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
