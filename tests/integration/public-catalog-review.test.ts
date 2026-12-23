import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import * as schema from "@/server/db/schema";
import {
  categories,
  products,
  productSizes,
  productTemplates,
} from "@/server/db/schema";

import { connectAsOwner } from "./db";
import { requireTestDatabaseUrl } from "./database-url";
import {
  FIXED_CATEGORIES,
  resetData,
  seedScenario,
  type Scenario,
} from "./fixtures";

// Review fixes for the public catalogue, end to end against real Postgres
// with row-level security: corrupt rows are skipped in lists, the category
// summary price comes from SQL, every unknown slug is 404, and unknown query
// parameters are ignored. Only storage is faked.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: {
    DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused_test",
    STORAGE_URL: "https://storage.invalid",
    STORAGE_KEY: "fake-storage-credential",
  },
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    storage: {
      from: (bucket: string) => ({
        getPublicUrl: (key: string) => ({
          data: {
            publicUrl: `https://storage.invalid/storage/v1/object/public/${bucket}/${key}`,
          },
        }),
      }),
    },
  }),
}));

const { db, close } = connectAsOwner();

// The application connection counts every statement drizzle sends, so tests
// can prove the number of queries does not grow with the data.
let statements = 0;
const appClient = postgres(requireTestDatabaseUrl(), {
  max: 1,
  prepare: false,
  onnotice: () => {},
});
const appDb = drizzle(appClient, {
  schema,
  logger: {
    logQuery: () => {
      statements += 1;
    },
  },
});
type AppTx = Parameters<Parameters<typeof appDb.transaction>[0]>[0];
Object.assign(globalThis, {
  __mmDatabase: {
    transaction<T>(fn: (tx: AppTx) => Promise<T>): Promise<T> {
      return appDb.transaction(async (tx) => {
        await tx.execute(sql`set local role mm_app`);
        return fn(tx);
      });
    },
  },
});
afterAll(async () => {
  delete (globalThis as { __mmDatabase?: unknown }).__mmDatabase;
  await close();
  await appClient.end();
});

const categoriesRoute = await import("@/app/api/categories/route");
const productsRoute = await import("@/app/api/products/route");
const productRoute = await import("@/app/api/products/[slug]/route");

const publicUrl = (key: string) =>
  `https://storage.invalid/storage/v1/object/public/product-images/${key}`;

async function get(path: string) {
  const url = new URL(path, "http://localhost");
  const request = new Request(url);
  let response: Response;
  if (url.pathname === "/api/categories") {
    response = await categoriesRoute.GET(request);
  } else if (url.pathname === "/api/products") {
    response = await productsRoute.GET(request);
  } else {
    const slug = decodeURIComponent(url.pathname.replace("/api/products/", ""));
    response = await productRoute.GET(request, {
      params: Promise.resolve({ slug }),
    });
  }
  return { status: response.status, body: (await response.json()) as unknown };
}

async function countStatements(path: string) {
  statements = 0;
  const response = await get(path);
  return { ...response, statements };
}

type Summary = {
  slug: string;
  name: string;
  purchaseMode: "buy" | "quote";
  imageUrl: string | null;
  fromPriceUsdCents: number | null;
  currency: string;
};
type CategoryBody = {
  categories: { slug: string; products: Summary[] }[];
};
type ListBody = {
  products: {
    slug: string;
    name: string;
    purchaseMode: "buy" | "quote";
    images: { url: string }[];
    sizes: { priceUsdCents: number }[];
  }[];
};

const fixedCategory = (slug: (typeof FIXED_CATEGORIES)[number]["slug"]) => {
  const found = FIXED_CATEGORIES.find((c) => c.slug === slug);
  if (!found) throw new Error("unknown fixed category");
  return found.id;
};

const INTERNAL_ERROR = {
  status: 500,
  body: {
    error: { code: "internal_error", message: "Something went wrong." },
  },
};
const NOT_FOUND = {
  status: 404,
  body: { error: { code: "not_found", message: expect.any(String) } },
};
const INVALID_INPUT = {
  status: 400,
  body: { error: { code: "invalid_input", message: expect.any(String) } },
};

describe("a product with corrupt data", () => {
  let s: Scenario;
  let secondId: string;

  beforeEach(async () => {
    await resetData(db);
    s = await seedScenario(db);
    const [second] = await db
      .insert(products)
      .values({
        categoryId: fixedCategory("canvas-wall-art"),
        slug: "second-canvas",
        name: "Second canvas",
        description: "Synthetic second product",
        productType: "canvas",
        sortOrder: 1,
      })
      .returning();
    secondId = second?.id ?? "";
    await db.insert(productSizes).values({
      productId: secondId,
      label: "10 x 10 in",
      widthIn: 10,
      heightIn: 10,
      priceUsdCents: 3100,
    });
  });

  const corruptions = {
    "an invalid print_area": async () => {
      await db
        .update(productTemplates)
        .set({ printArea: { x: "SECRET-PRINT-AREA", y: 0 } })
        .where(eq(productTemplates.id, s.activeTemplate.id));
    },
    "a bad image key": async () => {
      await db
        .update(products)
        .set({ imageKeys: ["../SECRET-KEY?token=1"] })
        .where(eq(products.id, s.activeProduct.id));
    },
    "a non-string attribute value": async () => {
      await db
        .update(productSizes)
        .set({ attributes: { pack: 3 } as unknown as Record<string, string> })
        .where(eq(productSizes.id, s.activeSize.id));
    },
  } as const;
  const cases = Object.keys(corruptions) as (keyof typeof corruptions)[];

  function captureLogs() {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    return () => {
      const calls = log.mock.calls.map((call) => call.map(String).join(" "));
      log.mockClear();
      for (const line of calls) {
        expect(line).not.toMatch(/SECRET|pack|print|\.\.\//i);
      }
      return calls;
    };
  }

  const skipped = () =>
    JSON.stringify({
      event: "catalog_product_skipped",
      productId: s.activeProduct.id,
    });

  test.each(cases)(
    "with %s is skipped from GET /api/products and logged by id only",
    async (name) => {
      await corruptions[name]();
      const logs = captureLogs();
      const { status, body } = await get(
        "/api/products?category=canvas-wall-art",
      );
      expect(status).toBe(200);
      expect((body as ListBody).products.map((p) => p.slug)).toEqual([
        "second-canvas",
      ]);
      expect(logs()).toEqual([skipped()]);
    },
  );

  test("with a bad image key is skipped from GET /api/categories and logged by id only", async () => {
    await corruptions["a bad image key"]();
    const logs = captureLogs();
    const { status, body } = await get("/api/categories");
    expect(status).toBe(200);
    const canvas = (body as CategoryBody).categories.find(
      (c) => c.slug === "canvas-wall-art",
    );
    expect(canvas?.products.map((p) => p.slug)).toEqual(["second-canvas"]);
    expect(logs()).toEqual([skipped()]);
  });

  test.each(["an invalid print_area", "a non-string attribute value"] as const)(
    "with %s stays in GET /api/categories, which returns none of the corrupt fields",
    async (name) => {
      await corruptions[name]();
      const logs = captureLogs();
      const { status, body } = await get("/api/categories");
      expect(status).toBe(200);
      const canvas = (body as CategoryBody).categories.find(
        (c) => c.slug === "canvas-wall-art",
      );
      expect(canvas?.products.map((p) => p.slug)).toEqual([
        "sample-canvas",
        "second-canvas",
      ]);
      expect(logs()).toEqual([]);
    },
  );

  test.each(cases)(
    "with %s answers a safe 500 internal_error on its detail page",
    async (name) => {
      await corruptions[name]();
      const logs = captureLogs();
      expect(await get("/api/products/sample-canvas")).toEqual(INTERNAL_ERROR);
      expect(logs()).toEqual([
        JSON.stringify({
          event: "catalog_read_failed",
          errorType: "CatalogError",
        }),
      ]);
      expect((await get("/api/products/second-canvas")).status).toBe(200);
    },
  );
});

describe("GET /api/categories lowest price from SQL", () => {
  async function addProduct(
    slug: string,
    category: (typeof FIXED_CATEGORIES)[number]["slug"],
    sizes: { priceUsdCents: number; active?: boolean }[],
    extra: { imageKeys?: string[]; sortOrder?: number } = {},
  ) {
    const [row] = await db
      .insert(products)
      .values({
        categoryId: fixedCategory(category),
        slug,
        name: `Product ${slug}`,
        description: "Synthetic",
        productType: "canvas",
        ...extra,
      })
      .returning();
    const productId = row?.id ?? "";
    for (let i = 0; i < sizes.length; i += 500) {
      await db.insert(productSizes).values(
        sizes.slice(i, i + 500).map((size, n) => ({
          productId,
          label: `Size ${i + n}`,
          widthIn: 10,
          heightIn: 12,
          sortOrder: i + n,
          attributes: { frame: `f${(i + n) % 5}` },
          ...size,
        })),
      );
    }
    return productId;
  }

  test("returns the same summaries as the full product lists, with a 2,000-size product, in a constant number of statements", async () => {
    await resetData(db);
    await addProduct("only-product", "canvas-wall-art", [
      { priceUsdCents: 2500 },
    ]);
    const small = await countStatements("/api/categories");
    expect(small.status).toBe(200);

    // A 2,000-size product whose cheapest size is archived, with templates,
    // plus 58 more products spread across the categories.
    const prices: { priceUsdCents: number; active?: boolean }[] = Array.from(
      { length: 2000 },
      (_, i) => ({
        priceUsdCents: 4000 + ((i * 7919) % 2000),
      }),
    );
    prices.push({ priceUsdCents: 100, active: false });
    const big = await addProduct("big-canvas", "canvas-wall-art", prices, {
      imageKeys: ["products/big/1.webp", "products/big/2.webp"],
      sortOrder: 5,
    });
    await db.insert(productTemplates).values(
      [0, 1, 2].map((n) => ({
        productId: big,
        variantLabel: `Variant ${n}`,
        templateImageKey: `templates/big/${n}.png`,
        printArea: { x: 0, y: 0, width: 1200, height: 1600 },
      })),
    );
    const slugs = FIXED_CATEGORIES.map((c) => c.slug);
    for (let p = 0; p < 58; p++) {
      await addProduct(
        `extra-${p}`,
        slugs[p % slugs.length] ?? "personalized-gifts",
        [
          { priceUsdCents: 900 + p },
          { priceUsdCents: 700 + p },
          { priceUsdCents: 50, active: false },
        ],
        { sortOrder: p % 3 },
      );
    }
    // Hidden from every public response: an archived product and a product
    // whose only size is archived.
    await addProduct(
      "archived-product",
      "canvas-wall-art",
      [{ priceUsdCents: 1 }],
      {},
    ).then((id) =>
      db.update(products).set({ active: false }).where(eq(products.id, id)),
    );
    await addProduct("no-active-size", "canvas-wall-art", [
      { priceUsdCents: 1, active: false },
    ]);
    await db
      .update(categories)
      .set({ description: "Wall pieces" })
      .where(eq(categories.id, fixedCategory("canvas-wall-art")));

    const large = await countStatements("/api/categories");
    expect(large.status).toBe(200);
    expect(large.statements).toBe(small.statements);
    expect(large.statements).toBeLessThanOrEqual(6);

    const body = large.body as CategoryBody;
    const canvas = body.categories.find((c) => c.slug === "canvas-wall-art");
    expect(canvas?.products.find((p) => p.slug === "big-canvas")).toEqual({
      slug: "big-canvas",
      name: "Product big-canvas",
      purchaseMode: "buy",
      imageUrl: publicUrl("products/big/1.webp"),
      fromPriceUsdCents: 4000,
      currency: "USD",
    });
    const all = body.categories.flatMap((c) => c.products.map((p) => p.slug));
    expect(all).toHaveLength(60);
    expect(all).not.toContain("archived-product");
    expect(all).not.toContain("no-active-size");

    // Independent check: each summary equals what the full product list,
    // which loads every size, implies for the same product.
    for (const category of body.categories) {
      const list = await get(`/api/products?category=${category.slug}`);
      expect(list.status).toBe(200);
      const expected = (list.body as ListBody).products.map((p) => ({
        slug: p.slug,
        name: p.name,
        purchaseMode: p.purchaseMode,
        imageUrl: p.images[0]?.url ?? null,
        fromPriceUsdCents:
          p.purchaseMode === "quote"
            ? null
            : Math.min(...p.sizes.map((x) => x.priceUsdCents)),
        currency: "USD",
      }));
      expect(category.products).toEqual(expected);
    }
    expect(body.categories.map((c) => Object.keys(c).sort())).toEqual(
      body.categories.map(() => ["description", "name", "products", "slug"]),
    );
  }, 60_000);
});

// A disabled product keeps its stored compare-at prices in the database but
// must expose nothing publicly, and the fields are absent rather than null.
describe("compare-at price", () => {
  let productId: string;

  beforeEach(async () => {
    await resetData(db);
    const [row] = await db
      .insert(products)
      .values({
        categoryId: fixedCategory("canvas-wall-art"),
        slug: "deal-canvas",
        name: "Deal canvas",
        description: "Synthetic",
        productType: "canvas",
        imageKeys: ["products/deal/1.webp"],
      })
      .returning();
    productId = row?.id ?? "";
    await db.insert(productSizes).values([
      {
        productId,
        label: "Small",
        widthIn: 10,
        heightIn: 10,
        priceUsdCents: 4900,
        compareAtPriceUsdCents: 9800,
        sortOrder: 0,
      },
      {
        productId,
        label: "Large",
        widthIn: 20,
        heightIn: 20,
        priceUsdCents: 8700,
        compareAtPriceUsdCents: 10000,
        sortOrder: 1,
      },
    ]);
  });

  const enable = () =>
    db
      .update(products)
      .set({ compareAtEnabled: true })
      .where(eq(products.id, productId));

  type DealSize = {
    label: string;
    priceUsdCents: number;
    compareAtUsdCents?: number;
    discountPercent?: number;
  };
  const sizesOf = async (path: string) => {
    const { status, body } = await get(path);
    expect(status).toBe(200);
    const list = (body as { products?: { sizes: DealSize[] }[] }).products;
    const sizes = list
      ? (list[0]?.sizes ?? [])
      : (body as { sizes: DealSize[] }).sizes;
    return sizes;
  };

  const paths = [
    "/api/products?category=canvas-wall-art",
    "/api/products/deal-canvas",
  ];

  test.each(paths)("%s shows both fields when it is switched on", async (p) => {
    await enable();
    expect(await sizesOf(p)).toEqual([
      {
        id: expect.any(String),
        label: "Small",
        attributes: {},
        widthIn: 10,
        heightIn: 10,
        priceUsdCents: 4900,
        compareAtUsdCents: 9800,
        discountPercent: 50,
        currency: "USD",
      },
      {
        id: expect.any(String),
        label: "Large",
        attributes: {},
        widthIn: 20,
        heightIn: 20,
        priceUsdCents: 8700,
        compareAtUsdCents: 10000,
        discountPercent: 13,
        currency: "USD",
      },
    ]);
  });

  test.each(paths)(
    "%s exposes nothing while it is switched off, though the prices are stored",
    async (p) => {
      const sizes = await sizesOf(p);
      expect(sizes.map((s) => s.priceUsdCents)).toEqual([4900, 8700]);
      for (const size of sizes) {
        expect(Object.keys(size)).not.toContain("compareAtUsdCents");
        expect(Object.keys(size)).not.toContain("discountPercent");
      }
      const stored = await db
        .select()
        .from(productSizes)
        .where(eq(productSizes.productId, productId));
      expect(stored.map((s) => s.compareAtPriceUsdCents).sort()).toEqual([
        10000, 9800,
      ]);
    },
  );

  test.each(paths)("%s never mentions compare-at when off", async (p) => {
    const { body } = await get(p);
    expect(JSON.stringify(body)).not.toContain("compareAt");
    expect(JSON.stringify(body)).not.toContain("discountPercent");
  });

  test("a size without a compare-at price shows nothing, even when switched on", async () => {
    await enable();
    await db
      .update(productSizes)
      .set({ compareAtPriceUsdCents: null })
      .where(eq(productSizes.label, "Large"));
    const sizes = await sizesOf("/api/products/deal-canvas");
    expect(sizes.map((s) => "compareAtUsdCents" in s)).toEqual([true, false]);
  });

  test("GET /api/categories carries the cheapest size's compare-at and discount", async () => {
    await enable();
    const { status, body, statements } =
      await countStatements("/api/categories");
    expect(status).toBe(200);
    expect(statements).toBeLessThanOrEqual(6);
    const canvas = (body as CategoryBody).categories.find(
      (c) => c.slug === "canvas-wall-art",
    );
    expect(canvas?.products[0]).toEqual({
      slug: "deal-canvas",
      name: "Deal canvas",
      purchaseMode: "buy",
      imageUrl: publicUrl("products/deal/1.webp"),
      fromPriceUsdCents: 4900,
      fromCompareAtUsdCents: 9800,
      fromDiscountPercent: 50,
      currency: "USD",
    });
  });

  test("GET /api/categories exposes nothing while it is switched off", async () => {
    const { body, statements } = await countStatements("/api/categories");
    expect(statements).toBeLessThanOrEqual(6);
    expect(JSON.stringify(body)).not.toContain("compareAt");
    const canvas = (body as CategoryBody).categories.find(
      (c) => c.slug === "canvas-wall-art",
    );
    expect(canvas?.products[0]).toMatchObject({ fromPriceUsdCents: 4900 });
    expect(Object.keys(canvas?.products[0] ?? {})).not.toContain(
      "fromDiscountPercent",
    );
    expect(Object.keys(canvas?.products[0] ?? {})).not.toContain(
      "fromCompareAtUsdCents",
    );
  });

  test("the from-block follows the cheapest size, not the one with the biggest discount", async () => {
    await enable();
    // The dearer size has the larger reference price; the block must still
    // describe the cheapest size.
    await db
      .update(productSizes)
      .set({ compareAtPriceUsdCents: 100_000 })
      .where(eq(productSizes.label, "Large"));
    const { body } = await get("/api/categories");
    const canvas = (body as CategoryBody).categories.find(
      (c) => c.slug === "canvas-wall-art",
    );
    expect(canvas?.products[0]).toMatchObject({
      fromPriceUsdCents: 4900,
      fromCompareAtUsdCents: 9800,
      fromDiscountPercent: 50,
    });
  });

  test("two active sizes with the same lowest price: the lowest id sets the from-block", async () => {
    await enable();
    await db.delete(productSizes).where(eq(productSizes.productId, productId));
    // Inserted in the opposite order of their ids, with different reference prices.
    await db.insert(productSizes).values([
      {
        id: "b0000000-0000-4000-8000-000000000002",
        productId,
        label: "Twin B",
        widthIn: 10,
        heightIn: 10,
        priceUsdCents: 4900,
        compareAtPriceUsdCents: 20000,
      },
      {
        id: "b0000000-0000-4000-8000-000000000001",
        productId,
        label: "Twin A",
        widthIn: 12,
        heightIn: 12,
        priceUsdCents: 4900,
        compareAtPriceUsdCents: 9800,
      },
    ]);
    const { body } = await get("/api/categories");
    const canvas = (body as CategoryBody).categories.find(
      (c) => c.slug === "canvas-wall-art",
    );
    expect(canvas?.products[0]).toMatchObject({
      fromPriceUsdCents: 4900,
      fromCompareAtUsdCents: 9800,
      fromDiscountPercent: 50,
    });
  });

  test("the from-block is absent when only the cheapest size lacks a compare-at", async () => {
    await enable();
    await db
      .update(productSizes)
      .set({ compareAtPriceUsdCents: null })
      .where(eq(productSizes.label, "Small"));
    const { body } = await get("/api/categories");
    expect(JSON.stringify(body)).not.toContain("compareAt");
  });

  test("an archived cheaper size never decides the from-block", async () => {
    await enable();
    await db.insert(productSizes).values({
      productId,
      label: "Archived cheap",
      widthIn: 5,
      heightIn: 5,
      priceUsdCents: 100,
      compareAtPriceUsdCents: 200,
      active: false,
    });
    const { body } = await get("/api/categories");
    const canvas = (body as CategoryBody).categories.find(
      (c) => c.slug === "canvas-wall-art",
    );
    expect(canvas?.products[0]).toMatchObject({
      fromPriceUsdCents: 4900,
      fromCompareAtUsdCents: 9800,
    });
  });
});

describe("slugs and query values", () => {
  beforeEach(async () => {
    await resetData(db);
    await seedScenario(db);
  });

  test.each([
    "does-not-exist",
    "hidden-acrylic",
    "UPPER",
    "Sample-Canvas",
    "Bad_Slug",
    "-x",
    "a.b",
    "a".repeat(201),
  ])("GET /api/products/%s is 404 not_found", async (slug) => {
    expect(await get(`/api/products/${encodeURIComponent(slug)}`)).toEqual(
      NOT_FOUND,
    );
  });

  test.each(["gadgets", "archived-category", "Canvas-Wall-Art", ""])(
    "GET /api/products?category=%s is 400 invalid_input",
    async (value) => {
      expect(
        await get(`/api/products?category=${encodeURIComponent(value)}`),
      ).toEqual(INVALID_INPUT);
    },
  );

  test("GET /api/categories ignores unknown query parameters", async () => {
    const plain = await get("/api/categories");
    expect(plain.status).toBe(200);
    expect(
      await get("/api/categories?utm_source=mail&category=gadgets&price=1"),
    ).toEqual(plain);
  });

  test("GET /api/products/[slug] ignores unknown query parameters", async () => {
    const plain = await get("/api/products/sample-canvas");
    expect(plain.status).toBe(200);
    expect(
      await get("/api/products/sample-canvas?utm_source=mail&price=1&id=x"),
    ).toEqual(plain);
  });
});
