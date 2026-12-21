import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import {
  categories,
  products,
  productSizes,
  productTemplates,
} from "@/server/db/schema";

import { connectAsOwner, type TestTx } from "./db";
import {
  FIXED_CATEGORIES,
  resetData,
  seedScenario,
  type Scenario,
} from "./fixtures";

// Public catalogue reads end to end: route handler -> Zod -> service ->
// withDbActor(public) -> real Postgres with row-level security. Only storage
// is faked (it would otherwise build URLs against a Supabase project).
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
// Same approach as storage.test.ts: production withDbActor runs unchanged and
// only the transaction boundary adds SET LOCAL ROLE mm_app.
const appDatabase = {
  transaction<T>(fn: (tx: TestTx) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`set local role mm_app`);
      return fn(tx);
    });
  },
};
Object.assign(globalThis, { __mmDatabase: appDatabase });
afterAll(async () => {
  delete (globalThis as { __mmDatabase?: unknown }).__mmDatabase;
  await close();
});

const categoriesRoute = await import("@/app/api/categories/route");
const productsRoute = await import("@/app/api/products/route");
const productRoute = await import("@/app/api/products/[slug]/route");

const publicUrl = (key: string) =>
  `https://storage.invalid/storage/v1/object/public/product-images/${key}`;

const INTERNAL_FIELDS = [
  "active",
  "sortOrder",
  "sort_order",
  "createdAt",
  "updatedAt",
  "created_at",
  "updated_at",
  "imageKeys",
  "image_keys",
  "templateImageKey",
  "template_image_key",
  "productId",
  "categoryId",
];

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

async function get(path: string) {
  const url = new URL(path, "http://localhost");
  const request = new Request(url);
  let response: Response;
  if (url.pathname === "/api/categories") {
    response = await categoriesRoute.GET(request);
  } else if (url.pathname === "/api/products") {
    response = await productsRoute.GET(request);
  } else {
    const slug = url.pathname.replace("/api/products/", "");
    response = await productRoute.GET(request, {
      params: Promise.resolve({ slug }),
    });
  }
  return { status: response.status, body: (await response.json()) as unknown };
}

type Extra = {
  size8x10: string;
  size24x36: string;
  gifts: string;
  giftsSize: string;
  archivedCategoryProduct: string;
  sizeless: string;
  statue: string;
};
let s: Scenario;
let extra: Extra;

function category(slug: (typeof FIXED_CATEGORIES)[number]["slug"]) {
  const found = FIXED_CATEGORIES.find((c) => c.slug === slug);
  if (!found) throw new Error("unknown fixed category");
  return found;
}

beforeEach(async () => {
  await resetData(db);
  s = await seedScenario(db);

  await db
    .update(products)
    .set({ imageKeys: ["products/sample/1.webp", "products/sample/2.webp"] })
    .where(eq(products.id, s.activeProduct.id));
  // Explicit order: sortOrder, not insertion or price order.
  await db
    .update(productSizes)
    .set({ sortOrder: 1 })
    .where(eq(productSizes.id, s.activeSize.id));
  const [size8x10, size24x36] = await db
    .insert(productSizes)
    .values([
      {
        productId: s.activeProduct.id,
        label: "8 x 10 in",
        widthIn: 8,
        heightIn: 10,
        priceUsdCents: 2900,
        sortOrder: 0,
        attributes: { shape: "Rectangle" },
      },
      {
        productId: s.activeProduct.id,
        label: "24 x 36 in",
        widthIn: 24,
        heightIn: 36,
        priceUsdCents: 9900,
        sortOrder: 2,
      },
    ])
    .returning();

  // A sized template (edge mode set) next to the fixture's size-less one
  // (edge mode unset), and an active template on the archived size.
  await db.insert(productTemplates).values([
    {
      productId: s.activeProduct.id,
      productSizeId: s.activeSize.id,
      variantLabel: "Gallery wrap",
      templateImageKey: "templates/sample/gallery.png",
      printArea: { x: 10, y: 20, width: 1180, height: 1560 },
      bleedPx: 30,
      edgeMode: "wrap",
      thicknessMm: 38,
      material: "canvas",
      sortOrder: 1,
    },
    {
      productId: s.activeProduct.id,
      productSizeId: s.archivedSize.id,
      variantLabel: "Archived size variant",
      templateImageKey: "templates/sample/archived-size.png",
      printArea: { x: 0, y: 0, width: 100, height: 100 },
    },
  ]);

  const [gifts] = await db
    .insert(products)
    .values({
      categoryId: category("personalized-gifts").id,
      slug: "photo-puzzle",
      name: "Photo puzzle",
      description: "Synthetic puzzle",
      productType: "puzzle",
    })
    .returning();
  const [giftsSize] = await db
    .insert(productSizes)
    .values({
      productId: gifts?.id ?? "",
      label: "500 pieces",
      widthIn: 16,
      heightIn: 20,
      priceUsdCents: 1999,
    })
    .returning();

  // Active product in a category that is then archived.
  const [archivedCategoryProduct] = await db
    .insert(products)
    .values({
      categoryId: category("home-lifestyle").id,
      slug: "home-mug",
      name: "Home mug",
      description: "Synthetic mug",
      productType: "mug",
    })
    .returning();
  await db.insert(productSizes).values({
    productId: archivedCategoryProduct?.id ?? "",
    label: "11 oz",
    widthIn: 3,
    heightIn: 4,
    priceUsdCents: 1500,
  });
  // Active product whose only size is archived.
  const [sizeless] = await db
    .insert(products)
    .values({
      categoryId: category("canvas-wall-art").id,
      slug: "sizeless-canvas",
      name: "Sizeless canvas",
      description: "No active size",
      productType: "canvas",
    })
    .returning();
  await db.insert(productSizes).values({
    productId: sizeless?.id ?? "",
    label: "Only size",
    widthIn: 5,
    heightIn: 5,
    priceUsdCents: 700,
    active: false,
  });

  // An active quote product: no active size, an archived size that must
  // never surface, and a gallery image.
  const [statue] = await db
    .insert(products)
    .values({
      categoryId: category("personalized-gifts").id,
      slug: "sample-statue",
      name: "Sample statue",
      description: "Synthetic statue",
      productType: "statue",
      purchaseMode: "quote",
      sortOrder: 1,
      imageKeys: ["products/statue/1.webp"],
    })
    .returning();
  await db.insert(productSizes).values({
    productId: statue?.id ?? "",
    label: "Statue archived size",
    widthIn: 6,
    heightIn: 9,
    priceUsdCents: 77700,
    active: false,
  });

  extra = {
    statue: statue?.id ?? "",
    size8x10: size8x10?.id ?? "",
    size24x36: size24x36?.id ?? "",
    gifts: gifts?.id ?? "",
    giftsSize: giftsSize?.id ?? "",
    archivedCategoryProduct: archivedCategoryProduct?.id ?? "",
    sizeless: sizeless?.id ?? "",
  };
});

async function archiveHomeCategory() {
  await db
    .update(categories)
    .set({ active: false })
    .where(eq(categories.id, category("home-lifestyle").id));
}

describe("GET /api/products/[slug] contract shape", () => {
  test("matches the contract for a seeded product", async () => {
    const { status, body } = await get("/api/products/sample-canvas");
    expect(status).toBe(200);
    expect(body).toEqual({
      id: s.activeProduct.id,
      slug: "sample-canvas",
      name: "Sample canvas",
      description: "Synthetic test product",
      productType: "canvas",
      purchaseMode: "buy",
      category: { slug: "canvas-wall-art", name: "Canvas & Wall Art" },
      images: [
        { url: publicUrl("products/sample/1.webp"), alt: "Sample canvas" },
        { url: publicUrl("products/sample/2.webp"), alt: "Sample canvas" },
      ],
      sizes: [
        {
          id: extra.size8x10,
          label: "8 x 10 in",
          attributes: { shape: "Rectangle" },
          widthIn: 8,
          heightIn: 10,
          priceUsdCents: 2900,
          currency: "USD",
        },
        {
          id: s.activeSize.id,
          label: "12 x 16 in",
          attributes: {},
          widthIn: 12,
          heightIn: 16,
          priceUsdCents: 4900,
          currency: "USD",
        },
        {
          id: extra.size24x36,
          label: "24 x 36 in",
          attributes: {},
          widthIn: 24,
          heightIn: 36,
          priceUsdCents: 9900,
          currency: "USD",
        },
      ],
      variants: expect.arrayContaining([
        {
          label: "Wall canvas",
          thicknessMm: null,
          material: null,
          sizeId: null,
        },
        {
          label: "Gallery wrap",
          thicknessMm: 38,
          material: "canvas",
          sizeId: s.activeSize.id,
        },
      ]),
      templates: expect.arrayContaining([
        {
          id: s.activeTemplate.id,
          sizeId: null,
          variantLabel: "Wall canvas",
          templateImageUrl: publicUrl("templates/sample-canvas.png"),
          printArea: { x: 0, y: 0, width: 1200, height: 1600 },
          bleedPx: 0,
          edgeMode: "none",
          thicknessMm: null,
          material: null,
        },
        {
          id: expect.any(String),
          sizeId: s.activeSize.id,
          variantLabel: "Gallery wrap",
          templateImageUrl: publicUrl("templates/sample/gallery.png"),
          printArea: { x: 10, y: 20, width: 1180, height: 1560 },
          bleedPx: 30,
          edgeMode: "wrap",
          thicknessMm: 38,
          material: "canvas",
        },
      ]),
    });
    const detail = body as { variants: unknown[]; templates: unknown[] };
    expect(detail.variants).toHaveLength(2);
    expect(detail.templates).toHaveLength(2);
  });

  test("every template's variantLabel and sizeId match one variant", async () => {
    const { body } = await get("/api/products/sample-canvas");
    const detail = body as {
      variants: { label: string; sizeId: string | null }[];
      templates: { variantLabel: string; sizeId: string | null }[];
    };
    for (const template of detail.templates) {
      expect(
        detail.variants.filter(
          (v) =>
            v.label === template.variantLabel && v.sizeId === template.sizeId,
        ),
      ).toHaveLength(1);
    }
  });
});

describe("archived rows never appear in a public response", () => {
  test("archived product: 404 not_found, and absent from every list", async () => {
    const detail = await get("/api/products/hidden-acrylic");
    expect(detail).toEqual({
      status: 404,
      body: { error: { code: "not_found", message: expect.any(String) } },
    });
    const list = await get("/api/products?category=canvas-wall-art");
    const all = await get("/api/categories");
    for (const text of [JSON.stringify(list.body), JSON.stringify(all.body)]) {
      expect(text).not.toContain("hidden-acrylic");
      expect(text).not.toContain(s.inactiveProduct.id);
      expect(text).not.toContain("Hidden acrylic");
    }
  });

  test("archived category: 404 for its list, absent from categories, its products 404", async () => {
    await archiveHomeCategory();
    expect(await get("/api/products?category=home-lifestyle")).toEqual({
      status: 404,
      body: { error: { code: "not_found", message: expect.any(String) } },
    });
    const all = await get("/api/categories");
    expect(all.status).toBe(200);
    const text = JSON.stringify(all.body);
    expect(text).not.toContain("home-lifestyle");
    expect(text).not.toContain("home-mug");
    expect((await get("/api/products/home-mug")).status).toBe(404);
  });

  test("an unknown product slug is 404 not_found", async () => {
    expect(await get("/api/products/does-not-exist")).toEqual({
      status: 404,
      body: { error: { code: "not_found", message: expect.any(String) } },
    });
  });

  test("archived size and a template on an archived size appear in no response", async () => {
    const responses = [
      await get("/api/products/sample-canvas"),
      await get("/api/products?category=canvas-wall-art"),
      await get("/api/categories"),
    ];
    for (const { status, body } of responses) {
      expect(status).toBe(200);
      const text = JSON.stringify(body);
      expect(text).not.toContain(s.archivedSize.id);
      expect(text).not.toContain("30 x 40 in");
      expect(text).not.toContain("Archived size variant");
      expect(text).not.toContain("archived-size.png");
      expect(text).not.toContain("12900");
    }
  });

  test("an archived template appears in no response", async () => {
    const { body } = await get("/api/products/sample-canvas");
    const text = JSON.stringify(body);
    expect(text).not.toContain(s.archivedTemplate.id);
    expect(text).not.toContain("Retired canvas");
    expect(text).not.toContain("retired-canvas.png");
  });

  test("a size archived after the fact disappears, and so does a template tied to it", async () => {
    await db
      .update(productSizes)
      .set({ active: false })
      .where(eq(productSizes.id, s.activeSize.id));
    const { body } = await get("/api/products/sample-canvas");
    const detail = body as {
      sizes: { id: string }[];
      templates: { variantLabel: string }[];
      variants: { label: string }[];
    };
    expect(detail.sizes.map((x) => x.id)).not.toContain(s.activeSize.id);
    expect(detail.templates.map((t) => t.variantLabel)).toEqual([
      "Wall canvas",
    ]);
    expect(detail.variants.map((v) => v.label)).toEqual(["Wall canvas"]);
  });

  test("a product whose only size is archived is hidden everywhere", async () => {
    expect((await get("/api/products/sizeless-canvas")).status).toBe(404);
    for (const path of [
      "/api/products?category=canvas-wall-art",
      "/api/categories",
    ]) {
      expect(JSON.stringify((await get(path)).body)).not.toContain(
        "sizeless-canvas",
      );
    }
  });

  test("no response carries an internal field at any depth", async () => {
    for (const path of [
      "/api/categories",
      "/api/products?category=canvas-wall-art",
      "/api/products?category=personalized-gifts",
      "/api/products/sample-canvas",
    ]) {
      const { status, body } = await get(path);
      expect(status).toBe(200);
      expect(allKeys(body).filter((k) => INTERNAL_FIELDS.includes(k))).toEqual(
        [],
      );
    }
  });

  test("raw storage keys only ever appear inside public URLs", async () => {
    const { body } = await get("/api/products/sample-canvas");
    const text = JSON.stringify(body);
    const quoted = /"(products|templates)\/[^"]*"/.exec(text);
    expect(quoted).toBeNull();
  });
});

describe("size attributes", () => {
  type Sized = { id: string; attributes: unknown }[];
  const attributes = { shape: "Circle", pack: "3" };

  async function sizesFrom(path: string): Promise<Sized> {
    const { status, body } = await get(path);
    expect(status).toBe(200);
    const parsed = body as
      { sizes: Sized } | { products: { slug: string; sizes: Sized }[] };
    if ("products" in parsed) {
      const product = parsed.products.find((p) => p.slug === "sample-canvas");
      if (!product) throw new Error("sample-canvas missing from the list");
      return product.sizes;
    }
    return parsed.sizes;
  }

  test.each([
    ["GET /api/products", "/api/products?category=canvas-wall-art"],
    ["GET /api/products/[slug]", "/api/products/sample-canvas"],
  ])(
    "%s returns a seeded size's attributes, and {} on the others",
    async (_label, path) => {
      await db
        .update(productSizes)
        .set({ attributes })
        .where(eq(productSizes.id, s.activeSize.id));
      const sizes = await sizesFrom(path);
      const byId = new Map(sizes.map((size) => [size.id, size.attributes]));
      expect(byId.get(s.activeSize.id)).toEqual(attributes);
      expect(byId.get(extra.size8x10)).toEqual({ shape: "Rectangle" });
      expect(byId.get(extra.size24x36)).toEqual({});
      for (const size of sizes) {
        expect(size).toHaveProperty("attributes");
        expect(size.attributes).not.toBeNull();
      }
    },
  );

  test.each([
    ["GET /api/products", "/api/products?category=personalized-gifts"],
    ["GET /api/products/[slug]", "/api/products/photo-puzzle"],
  ])(
    "%s always includes attributes as {} when the size has none",
    async (_label, path) => {
      const { body } = await get(path);
      const parsed = body as
        { sizes: Sized } | { products: { sizes: Sized }[] };
      const sizes =
        "products" in parsed
          ? parsed.products.flatMap((p) => p.sizes)
          : parsed.sizes;
      expect(sizes).toHaveLength(1);
      expect(sizes[0]).toHaveProperty("attributes", {});
    },
  );
});

describe("prices", () => {
  test("equal database cents with currency USD for every size", async () => {
    const dbSizes = await db
      .select()
      .from(productSizes)
      .where(eq(productSizes.productId, s.activeProduct.id));
    const expected = new Map(
      dbSizes
        .filter((row) => row.active)
        .map((row) => [row.id, row.priceUsdCents]),
    );
    const { body } = await get("/api/products/sample-canvas");
    const sizes = (
      body as {
        sizes: { id: string; priceUsdCents: number; currency: string }[];
      }
    ).sizes;
    expect(sizes).toHaveLength(expected.size);
    for (const size of sizes) {
      expect(size.priceUsdCents).toBe(expected.get(size.id));
      expect(Number.isInteger(size.priceUsdCents)).toBe(true);
      expect(size.currency).toBe("USD");
    }
  });

  test("a changed database price shows up immediately, with no cached copy", async () => {
    await db
      .update(productSizes)
      .set({ priceUsdCents: 5300 })
      .where(eq(productSizes.id, s.activeSize.id));
    const { body } = await get("/api/products/sample-canvas");
    const sizes = (body as { sizes: { id: string; priceUsdCents: number }[] })
      .sizes;
    expect(sizes.find((x) => x.id === s.activeSize.id)?.priceUsdCents).toBe(
      5300,
    );
  });

  test("fromPriceUsdCents is the lowest active size price, ignoring the archived one", async () => {
    const { body } = await get("/api/categories");
    const canvas = (
      body as {
        categories: {
          slug: string;
          products: {
            slug: string;
            fromPriceUsdCents: number;
            currency: string;
          }[];
        }[];
      }
    ).categories.find((c) => c.slug === "canvas-wall-art");
    expect(canvas?.products).toEqual([
      {
        slug: "sample-canvas",
        name: "Sample canvas",
        purchaseMode: "buy",
        imageUrl: publicUrl("products/sample/1.webp"),
        fromPriceUsdCents: 2900,
        currency: "USD",
      },
    ]);
  });
});

describe("categories and products", () => {
  test("GET /api/categories lists active categories in order with their products", async () => {
    const { status, body } = await get("/api/categories");
    expect(status).toBe(200);
    const list = (
      body as {
        categories: {
          slug: string;
          name: string;
          description: string;
          products: { slug: string }[];
        }[];
      }
    ).categories;
    // archived-category is inactive, so only the four fixed ones show.
    expect(list.map((c) => c.slug)).toEqual([
      "canvas-wall-art",
      "posters-framed-prints",
      "home-lifestyle",
      "personalized-gifts",
    ]);
    expect(list.map((c) => c.products.map((p) => p.slug))).toEqual([
      ["sample-canvas"],
      [],
      ["home-mug"],
      ["photo-puzzle", "sample-statue"],
    ]);
    expect(list[0]).toMatchObject({
      name: "Canvas & Wall Art",
      description: "",
    });
  });

  test("products appear under the right category only", async () => {
    const canvas = await get("/api/products?category=canvas-wall-art");
    const gifts = await get("/api/products?category=personalized-gifts");
    const posters = await get("/api/products?category=posters-framed-prints");
    const slugs = (r: { body: unknown }) =>
      (r.body as { products: { slug: string }[] }).products.map((p) => p.slug);
    expect(slugs(canvas)).toEqual(["sample-canvas"]);
    expect(slugs(gifts)).toEqual(["photo-puzzle", "sample-statue"]);
    expect(posters).toEqual({ status: 200, body: { products: [] } });
    const [puzzle] = (gifts.body as { products: unknown[] }).products;
    expect(puzzle).toEqual({
      id: extra.gifts,
      slug: "photo-puzzle",
      name: "Photo puzzle",
      description: "Synthetic puzzle",
      productType: "puzzle",
      purchaseMode: "buy",
      category: { slug: "personalized-gifts", name: "Personalized Gifts" },
      images: [],
      sizes: [
        {
          id: extra.giftsSize,
          label: "500 pieces",
          attributes: {},
          widthIn: 16,
          heightIn: 20,
          priceUsdCents: 1999,
          currency: "USD",
        },
      ],
      variants: [],
    });
  });

  test("the list does not include templates", async () => {
    const { body } = await get("/api/products?category=canvas-wall-art");
    const [product] = (body as { products: Record<string, unknown>[] })
      .products;
    expect(product).not.toHaveProperty("templates");
    expect(product?.variants).toHaveLength(2);
  });

  test("sizes are ordered by sortOrder, then id", async () => {
    await db
      .update(productSizes)
      .set({ sortOrder: 1 })
      .where(eq(productSizes.id, extra.size8x10));
    const { body } = await get("/api/products/sample-canvas");
    const sizes = (body as { sizes: { id: string }[] }).sizes;
    const tied = [extra.size8x10, s.activeSize.id].sort();
    expect(sizes.map((x) => x.id)).toEqual([...tied, extra.size24x36]);
  });

  test.each([
    "/api/products",
    "/api/products?category=gadgets",
    "/api/products?category=canvas-wall-art&category=home-lifestyle",
    "/api/products?category=canvas-wall-art&price=1",
  ])("%s is 400 invalid_input", async (path) => {
    expect(await get(path)).toEqual({
      status: 400,
      body: { error: { code: "invalid_input", message: expect.any(String) } },
    });
  });
});

describe("quote products", () => {
  const statueBody = () => ({
    id: extra.statue,
    slug: "sample-statue",
    name: "Sample statue",
    description: "Synthetic statue",
    productType: "statue",
    purchaseMode: "quote",
    category: { slug: "personalized-gifts", name: "Personalized Gifts" },
    images: [
      { url: publicUrl("products/statue/1.webp"), alt: "Sample statue" },
    ],
    sizes: [],
    variants: [],
  });

  test("GET /api/categories lists an active quote product with a null price", async () => {
    const { status, body } = await get("/api/categories");
    expect(status).toBe(200);
    const gifts = (
      body as { categories: { slug: string; products: unknown[] }[] }
    ).categories.find((c) => c.slug === "personalized-gifts");
    expect(gifts?.products).toEqual([
      {
        slug: "photo-puzzle",
        name: "Photo puzzle",
        purchaseMode: "buy",
        imageUrl: null,
        fromPriceUsdCents: 1999,
        currency: "USD",
      },
      {
        slug: "sample-statue",
        name: "Sample statue",
        purchaseMode: "quote",
        imageUrl: publicUrl("products/statue/1.webp"),
        fromPriceUsdCents: null,
        currency: "USD",
      },
    ]);
  });

  test("GET /api/products lists the quote product with sizes []", async () => {
    const { status, body } = await get(
      "/api/products?category=personalized-gifts",
    );
    expect(status).toBe(200);
    const statue = (body as { products: { slug: string }[] }).products.find(
      (product) => product.slug === "sample-statue",
    );
    expect(statue).toEqual(statueBody());
  });

  test("GET /api/products/[slug] returns the quote product with sizes [] and no templates", async () => {
    expect(await get("/api/products/sample-statue")).toEqual({
      status: 200,
      body: { ...statueBody(), templates: [] },
    });
  });

  test("a size-less template on a quote product is returned; nothing priced is", async () => {
    await db.insert(productTemplates).values({
      productId: extra.statue,
      variantLabel: "Statue preview",
      templateImageKey: "templates/statue/preview.png",
      printArea: { x: 0, y: 0, width: 600, height: 900 },
    });
    const { status, body } = await get("/api/products/sample-statue");
    expect(status).toBe(200);
    const detail = body as {
      sizes: unknown[];
      variants: { label: string }[];
      templates: { variantLabel: string }[];
    };
    expect(detail.sizes).toEqual([]);
    expect(detail.variants.map((v) => v.label)).toEqual(["Statue preview"]);
    expect(detail.templates.map((t) => t.variantLabel)).toEqual([
      "Statue preview",
    ]);
  });

  test("the quote product's archived size never appears", async () => {
    for (const path of [
      "/api/categories",
      "/api/products?category=personalized-gifts",
      "/api/products/sample-statue",
    ]) {
      const text = JSON.stringify((await get(path)).body);
      expect(text).not.toContain("Statue archived size");
      expect(text).not.toContain("77700");
    }
  });

  test("an inactive quote product is hidden everywhere", async () => {
    await db
      .update(products)
      .set({ active: false })
      .where(eq(products.id, extra.statue));
    expect((await get("/api/products/sample-statue")).status).toBe(404);
    for (const path of [
      "/api/categories",
      "/api/products?category=personalized-gifts",
    ]) {
      expect(JSON.stringify((await get(path)).body)).not.toContain(
        "sample-statue",
      );
    }
  });

  test("a buy product with no sizes at all is still hidden", async () => {
    await db.insert(products).values({
      categoryId: category("personalized-gifts").id,
      slug: "bare-buy",
      name: "Bare buy",
      description: "No sizes",
      productType: "cards",
    });
    expect((await get("/api/products/bare-buy")).status).toBe(404);
    for (const path of [
      "/api/categories",
      "/api/products?category=personalized-gifts",
    ]) {
      expect(JSON.stringify((await get(path)).body)).not.toContain("bare-buy");
    }
  });

  test("a corrupt quote product is skipped by the list and is a 500 on its own page", async () => {
    await db.insert(productTemplates).values({
      productId: extra.statue,
      variantLabel: "Broken",
      templateImageKey: "templates/statue/broken.png",
      printArea: { x: 0 },
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const list = await get("/api/products?category=personalized-gifts");
    expect(list.status).toBe(200);
    expect(
      (list.body as { products: { slug: string }[] }).products.map(
        (p) => p.slug,
      ),
    ).toEqual(["photo-puzzle"]);
    expect(await get("/api/products/sample-statue")).toEqual({
      status: 500,
      body: {
        error: { code: "internal_error", message: "Something went wrong." },
      },
    });
    expect(JSON.stringify(errors.mock.calls)).toContain(extra.statue);
  });
});
