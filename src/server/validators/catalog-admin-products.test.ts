import { describe, expect, test } from "vitest";

import {
  adminProductCreateSchema,
  adminProductDetailSchema,
  adminProductPatchSchema,
  adminProductsQuerySchema,
  adminSizeSchema,
  productSummarySchema,
} from "./catalog";

const categoryId = "c47e9000-0000-4000-8000-000000000001";
const stamp = "2026-01-02T03:04:05.678Z";
const base = {
  categoryId,
  slug: "sample-canvas",
  name: "Sample canvas",
  description: "Line one\nLine two",
  productType: "canvas",
};
const keyA =
  "products/11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp";

const accepts = (
  schema: { safeParse(v: unknown): { success: boolean } },
  v: unknown,
) => schema.safeParse(v).success;

describe("adminProductCreateSchema", () => {
  test("accepts the minimal body and both purchase modes", () => {
    expect(accepts(adminProductCreateSchema, base)).toBe(true);
    expect(
      accepts(adminProductCreateSchema, { ...base, purchaseMode: "buy" }),
    ).toBe(true);
    expect(
      accepts(adminProductCreateSchema, {
        ...base,
        purchaseMode: "quote",
        sortOrder: 10000,
      }),
    ).toBe(true);
  });

  test("does not default purchaseMode in the schema output", () => {
    const parsed = adminProductCreateSchema.parse(base);
    expect(parsed.purchaseMode).toBeUndefined();
  });

  test.each([
    ["active", true],
    ["imageKeys", []],
    ["id", "11111111-1111-4111-8111-111111111111"],
    ["currency", "USD"],
    ["createdAt", stamp],
    ["updatedAt", stamp],
    ["expectedUpdatedAt", stamp],
  ])("rejects the unknown key %s", (key, value) => {
    expect(accepts(adminProductCreateSchema, { ...base, [key]: value })).toBe(
      false,
    );
  });

  test.each([
    ["purchaseMode", "rent"],
    ["purchaseMode", null],
    ["categoryId", "not-a-uuid"],
    ["slug", "Bad Slug"],
    ["slug", ""],
    ["name", ""],
    ["name", "x".repeat(121)],
    ["name", "line\nbreak"],
    ["name", "a<b"],
    ["name", "a>b"],
    ["description", "x".repeat(2001)],
    ["description", "é".repeat(3001)],
    ["description", "line\r\nbreak"],
    ["description", "tab\there"],
    ["description", "nul\u0000"],
    ["description", "del\u007f"],
    ["description", "<script>"],
    ["description", "c1\u0085"],
    ["description", "ls\u2028"],
    ["description", "ps\u2029"],
    ["description", "bidi\u202e"],
    ["description", "iso\u2066"],
    ["name", "c1\u009f"],
    ["name", "ls\u2028"],
    ["name", "bidi\u202a"],
    ["name", "iso\u2069"],
    ["productType", "Canvas"],
    ["productType", ""],
    ["productType", "x".repeat(41)],
    ["sortOrder", 10001],
    ["sortOrder", -1],
    ["sortOrder", 1.5],
  ])("rejects %s = %j", (key, value) => {
    expect(accepts(adminProductCreateSchema, { ...base, [key]: value })).toBe(
      false,
    );
  });

  test("description limits: 2000 characters, 6000 bytes, empty allowed", () => {
    expect(
      accepts(adminProductCreateSchema, { ...base, description: "" }),
    ).toBe(true);
    expect(
      accepts(adminProductCreateSchema, {
        ...base,
        description: "x".repeat(2000),
      }),
    ).toBe(true);
    // 2000 three-byte characters is 6000 bytes: the limit exactly.
    expect(
      accepts(adminProductCreateSchema, {
        ...base,
        description: "€".repeat(2000),
      }),
    ).toBe(true);
    // 1501 four-byte characters is 6004 bytes, under 2000 characters.
    expect(
      accepts(adminProductCreateSchema, {
        ...base,
        description: "😀".repeat(1501),
      }),
    ).toBe(false);
    expect(
      accepts(adminProductCreateSchema, {
        ...base,
        description: "😀".repeat(1500),
      }),
    ).toBe(true);
  });

  test("requires the contract's required fields", () => {
    for (const key of [
      "categoryId",
      "slug",
      "name",
      "description",
      "productType",
    ]) {
      const { [key as keyof typeof base]: _removed, ...rest } = base;
      void _removed;
      expect(accepts(adminProductCreateSchema, rest)).toBe(false);
    }
  });
});

describe("adminProductPatchSchema", () => {
  test("needs expectedUpdatedAt and at least one other field", () => {
    expect(accepts(adminProductPatchSchema, { name: "x" })).toBe(false);
    expect(accepts(adminProductPatchSchema, { expectedUpdatedAt: stamp })).toBe(
      false,
    );
    expect(
      accepts(adminProductPatchSchema, { name: "x", expectedUpdatedAt: stamp }),
    ).toBe(true);
  });

  test("accepts every editable field", () => {
    expect(
      accepts(adminProductPatchSchema, {
        ...base,
        purchaseMode: "quote",
        sortOrder: 3,
        active: true,
        imageKeys: [keyA],
        expectedUpdatedAt: stamp,
      }),
    ).toBe(true);
  });

  test.each([["id"], ["currency"], ["createdAt"], ["updatedAt"]])(
    "rejects the unknown key %s",
    (key) => {
      expect(
        accepts(adminProductPatchSchema, {
          name: "x",
          [key]: "y",
          expectedUpdatedAt: stamp,
        }),
      ).toBe(false);
    },
  );

  test("accepts at most 10 image keys", () => {
    const keys = (n: number) =>
      Array.from({ length: n }, (_, i) => `${keyA}-${i}`);
    expect(
      accepts(adminProductPatchSchema, {
        imageKeys: keys(10),
        expectedUpdatedAt: stamp,
      }),
    ).toBe(true);
    expect(
      accepts(adminProductPatchSchema, {
        imageKeys: keys(11),
        expectedUpdatedAt: stamp,
      }),
    ).toBe(false);
  });

  test("rejects duplicate image keys and non-UTC or malformed timestamps", () => {
    expect(
      accepts(adminProductPatchSchema, {
        imageKeys: [keyA, keyA],
        expectedUpdatedAt: stamp,
      }),
    ).toBe(false);
    expect(
      accepts(adminProductPatchSchema, {
        imageKeys: [],
        expectedUpdatedAt: stamp,
      }),
    ).toBe(true);
    expect(
      accepts(adminProductPatchSchema, {
        name: "x",
        expectedUpdatedAt: "2026-01-02T03:04:05+02:00",
      }),
    ).toBe(false);
    expect(
      accepts(adminProductPatchSchema, {
        name: "x",
        expectedUpdatedAt: "yesterday",
      }),
    ).toBe(false);
  });

  test("accepts compareAtEnabled as the only changed field", () => {
    expect(
      accepts(adminProductPatchSchema, {
        compareAtEnabled: true,
        expectedUpdatedAt: stamp,
      }),
    ).toBe(true);
    expect(
      accepts(adminProductPatchSchema, {
        compareAtEnabled: false,
        expectedUpdatedAt: stamp,
      }),
    ).toBe(true);
  });

  test.each(["yes", 1, null, "true"])(
    "rejects compareAtEnabled = %j",
    (value) => {
      expect(
        accepts(adminProductPatchSchema, {
          compareAtEnabled: value,
          expectedUpdatedAt: stamp,
        }),
      ).toBe(false);
    },
  );

  test("create never accepts compareAtEnabled: a new product starts switched off", () => {
    expect(
      accepts(adminProductCreateSchema, { ...base, compareAtEnabled: true }),
    ).toBe(false);
  });

  test("applies the same text rules as create", () => {
    expect(
      accepts(adminProductPatchSchema, {
        description: "a\rb",
        expectedUpdatedAt: stamp,
      }),
    ).toBe(false);
    expect(
      accepts(adminProductPatchSchema, {
        name: "a<b",
        expectedUpdatedAt: stamp,
      }),
    ).toBe(false);
    expect(
      accepts(adminProductPatchSchema, {
        purchaseMode: "other",
        expectedUpdatedAt: stamp,
      }),
    ).toBe(false);
  });
});

describe("adminProductsQuerySchema", () => {
  test("defaults status to all and accepts category and status", () => {
    expect(adminProductsQuerySchema.parse({})).toEqual({ status: "all" });
    expect(
      adminProductsQuerySchema.parse({
        category: "canvas-wall-art",
        status: "archived",
      }),
    ).toEqual({
      category: "canvas-wall-art",
      status: "archived",
    });
  });

  test("rejects extra, repeated, malformed and unknown values", () => {
    expect(accepts(adminProductsQuerySchema, { page: "2" })).toBe(false);
    expect(accepts(adminProductsQuerySchema, { category: ["a", "b"] })).toBe(
      false,
    );
    expect(accepts(adminProductsQuerySchema, { category: "Bad Slug" })).toBe(
      false,
    );
    expect(accepts(adminProductsQuerySchema, { status: "deleted" })).toBe(
      false,
    );
  });

  test("an unknown but well-formed slug is accepted", () => {
    expect(
      accepts(adminProductsQuerySchema, { category: "no-such-category" }),
    ).toBe(true);
  });
});

describe("admin product output schemas", () => {
  const summary = {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "sample",
    name: "Sample",
    productType: "canvas",
    purchaseMode: "quote",
    category: { id: categoryId, slug: "canvas-wall-art", name: "Canvas" },
    sortOrder: 0,
    active: false,
    imageCount: 0,
    activeSizeCount: 0,
    fromPriceUsdCents: null,
    currency: "USD",
    compareAtEnabled: false,
    createdAt: stamp,
    updatedAt: stamp,
  };

  test("ProductSummary includes purchaseMode, currency and a nullable price", () => {
    const parsed = productSummarySchema.parse(summary);
    expect(parsed).toMatchObject({
      purchaseMode: "quote",
      currency: "USD",
      fromPriceUsdCents: null,
    });
    expect(
      accepts(productSummarySchema, { ...summary, purchaseMode: undefined }),
    ).toBe(false);
  });

  test("ProductSummary always carries compareAtEnabled and no from-compare-at", () => {
    expect(productSummarySchema.parse(summary).compareAtEnabled).toBe(false);
    expect(
      productSummarySchema.parse({ ...summary, compareAtEnabled: true })
        .compareAtEnabled,
    ).toBe(true);
    expect(
      accepts(productSummarySchema, {
        ...summary,
        compareAtEnabled: undefined,
      }),
    ).toBe(false);
    expect(
      Object.keys(
        productSummarySchema.parse({
          ...summary,
          fromCompareAtUsdCents: 9800,
        }),
      ),
    ).not.toContain("fromCompareAtUsdCents");
  });

  test("AdminProductDetail includes purchaseMode, keys, images, sizes and templates", () => {
    const {
      imageCount: _a,
      activeSizeCount: _b,
      fromPriceUsdCents: _c,
      currency: _d,
      ...core
    } = summary;
    void [_a, _b, _c, _d];
    const detail = {
      ...core,
      description: "",
      imageKeys: [keyA],
      images: [{ key: keyA, url: "https://storage.invalid/x.webp" }],
      sizes: [],
      templates: [],
    };
    expect(adminProductDetailSchema.parse(detail)).toMatchObject({
      purchaseMode: "quote",
      imageKeys: [keyA],
      compareAtEnabled: false,
    });
    expect(
      accepts(adminProductDetailSchema, { ...detail, purchaseMode: undefined }),
    ).toBe(false);
    expect(
      accepts(adminProductDetailSchema, {
        ...detail,
        compareAtEnabled: undefined,
      }),
    ).toBe(false);
  });

  test("AdminSize always carries compareAtPriceUsdCents, integer or null", () => {
    const size = {
      id: "22222222-2222-4222-8222-222222222222",
      label: "12 x 16 in",
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
      compareAtPriceUsdCents: null,
      currency: "USD",
      attributes: {},
      sortOrder: 0,
      active: true,
      createdAt: stamp,
      updatedAt: stamp,
    };
    expect(adminSizeSchema.parse(size).compareAtPriceUsdCents).toBeNull();
    expect(
      adminSizeSchema.parse({ ...size, compareAtPriceUsdCents: 9800 })
        .compareAtPriceUsdCents,
    ).toBe(9800);
    expect(
      accepts(adminSizeSchema, { ...size, compareAtPriceUsdCents: undefined }),
    ).toBe(false);
  });
});
