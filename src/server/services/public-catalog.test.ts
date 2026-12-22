import { beforeEach, describe, expect, test, vi } from "vitest";

import { withDbActor } from "@/server/db/client";

import { CatalogError } from "./catalog-errors";
import {
  createPublicCatalogService,
  type CatalogRows,
  type CategorySummaryRows,
} from "./public-catalog";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: {
    DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused_test",
    STORAGE_URL: "https://storage.invalid",
    STORAGE_KEY: "fake-storage-credential",
  },
}));
vi.mock("@/server/db/client", () => ({ withDbActor: vi.fn() }));

const ids = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// One fixture serves every loader: the category summaries read `prices`,
// the product reads read `sizes` and `templates`.
const rows: CatalogRows & CategorySummaryRows = {
  categories: [
    {
      id: ids(1),
      slug: "canvas-wall-art",
      name: "Canvas & Wall Art",
      description: "Wall pieces",
      sortOrder: 1,
      active: true,
    },
  ],
  products: [
    {
      id: ids(10),
      categoryId: ids(1),
      slug: "sample-canvas",
      name: "Sample canvas",
      description: "Synthetic",
      productType: "canvas",
      purchaseMode: "buy",
      imageKeys: ["products/a.webp"],
      active: true,
      sortOrder: 0,
      compareAtEnabled: false,
    },
  ],
  sizes: [
    {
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
    },
  ],
  templates: [],
  prices: [
    {
      productId: ids(10),
      fromPriceUsdCents: 4900,
      fromCompareAtUsdCents: null,
    },
  ],
};

const productImageUrl = vi.fn(
  (bucket: string, key: string) => `https://storage.invalid/${bucket}/${key}`,
);
const service = createPublicCatalogService({ productImageUrl });
const dbActor = vi.mocked(withDbActor);

beforeEach(() => {
  dbActor.mockResolvedValue(rows);
});

test.each([
  ["listCategories", () => service.listCategories()],
  ["listProducts", () => service.listProducts("canvas-wall-art")],
  ["getProduct", () => service.getProduct("sample-canvas")],
])(
  "%s reads as the explicit public actor, with no guard",
  async (_name, run) => {
    await run();
    expect(dbActor).toHaveBeenCalledExactlyOnceWith(
      { kind: "public" },
      expect.any(Function),
    );
  },
);

test("images come from the product-images public URL builder, never raw keys", async () => {
  const [product] = await service.listProducts("canvas-wall-art");
  expect(productImageUrl).toHaveBeenCalledWith(
    "product-images",
    "products/a.webp",
  );
  expect(product?.images).toEqual([
    {
      url: "https://storage.invalid/product-images/products/a.webp",
      alt: "Sample canvas",
    },
  ]);
});

describe("listCategories", () => {
  test("returns category summaries with the lowest price", async () => {
    expect(await service.listCategories()).toEqual([
      {
        slug: "canvas-wall-art",
        name: "Canvas & Wall Art",
        description: "Wall pieces",
        products: [
          {
            slug: "sample-canvas",
            name: "Sample canvas",
            purchaseMode: "buy",
            imageUrl: "https://storage.invalid/product-images/products/a.webp",
            fromPriceUsdCents: 4900,
            currency: "USD",
          },
        ],
      },
    ]);
  });
});

describe("listProducts", () => {
  test("returns list items without templates or internal fields", async () => {
    const [product] = await service.listProducts("canvas-wall-art");
    expect(product).not.toHaveProperty("templates");
    expect(product).not.toHaveProperty("active");
    expect(product).not.toHaveProperty("imageKeys");
    expect(product?.category).toEqual({
      slug: "canvas-wall-art",
      name: "Canvas & Wall Art",
    });
  });

  test("an archived or unknown category is not_found", async () => {
    dbActor.mockResolvedValue({ ...rows, categories: [], products: [] });
    await expect(service.listProducts("canvas-wall-art")).rejects.toMatchObject(
      {
        name: "CatalogError",
        code: "not_found",
      },
    );
  });

  test("an active category without products is an empty list", async () => {
    dbActor.mockResolvedValue({ ...rows, products: [], sizes: [] });
    expect(await service.listProducts("canvas-wall-art")).toEqual([]);
  });

  test("an archived category row returned by the loader is still not_found", async () => {
    dbActor.mockResolvedValue({
      ...rows,
      categories: rows.categories.map((c) => ({ ...c, active: false })),
    });
    await expect(
      service.listProducts("canvas-wall-art"),
    ).rejects.toBeInstanceOf(CatalogError);
  });
});

describe("getProduct", () => {
  test("returns the product with its templates", async () => {
    const detail = await service.getProduct("sample-canvas");
    expect(detail.slug).toBe("sample-canvas");
    expect(detail.templates).toEqual([]);
  });

  test("an archived or unknown product is not_found", async () => {
    dbActor.mockResolvedValue({ ...rows, products: [], sizes: [] });
    await expect(service.getProduct("sample-canvas")).rejects.toMatchObject({
      code: "not_found",
    });
  });

  test("an archived product row returned by the loader is still not_found", async () => {
    dbActor.mockResolvedValue({
      ...rows,
      products: rows.products.map((p) => ({ ...p, active: false })),
    });
    await expect(service.getProduct("sample-canvas")).rejects.toMatchObject({
      code: "not_found",
    });
  });

  test("a product that has no active size is not_found", async () => {
    dbActor.mockResolvedValue({ ...rows, sizes: [] });
    await expect(service.getProduct("sample-canvas")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("failures", () => {
  test("database errors become a typed data_failure with no cause", async () => {
    dbActor.mockRejectedValue(
      new Error("password authentication failed for user"),
    );
    const error: unknown = await service
      .getProduct("sample-canvas")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CatalogError);
    expect(error).toMatchObject({ code: "data_failure" });
    expect(error).not.toHaveProperty("cause");
    expect(String(error)).not.toContain("password");
  });

  test("an unusable image key on the detail page becomes a typed data_failure", async () => {
    productImageUrl.mockImplementationOnce(() => {
      throw new Error("bad key");
    });
    await expect(service.getProduct("sample-canvas")).rejects.toMatchObject({
      code: "data_failure",
    });
  });
});

describe("lists skip a product with corrupt data", () => {
  const second = {
    ...rows.products[0],
    id: ids(11),
    slug: "second-canvas",
    imageKeys: [],
    sortOrder: 1,
  } as CatalogRows["products"][number];
  const withSecond = {
    ...rows,
    products: [...rows.products, second],
    sizes: [
      ...rows.sizes,
      { ...rows.sizes[0], id: ids(101), productId: ids(11) },
    ] as CatalogRows["sizes"],
    prices: [...rows.prices, { productId: ids(11), fromPriceUsdCents: 2900 }],
  };

  test.each([
    ["listProducts", () => service.listProducts("canvas-wall-art")],
    ["listCategories", () => service.listCategories()],
  ])(
    "%s skips it, keeps the rest and logs only the product id",
    async (_name, run) => {
      dbActor.mockResolvedValue(withSecond);
      productImageUrl.mockImplementationOnce(() => {
        throw new Error("bad key secret-value");
      });
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const result = (await run()) as unknown[];
      const text = JSON.stringify(result);
      expect(text).toContain("second-canvas");
      expect(text).not.toContain('"sample-canvas"');
      expect(log.mock.calls).toEqual([
        [
          JSON.stringify({
            event: "catalog_product_skipped",
            productId: ids(10),
          }),
        ],
      ]);
    },
  );
});
