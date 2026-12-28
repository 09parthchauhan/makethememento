import { describe, expect, test, vi } from "vitest";

import {
  createAdminProduct,
  createAdminSize,
  createAdminTemplate,
  getAdminProduct,
  listAdminCategories,
  listAdminProducts,
  updateAdminCategory,
  updateAdminProduct,
  updateAdminSize,
  updateAdminTemplate,
  uploadGalleryImage,
  uploadTemplateImage,
} from "./admin-api-client";

const SIZE_ID = "00000000-0000-4000-8000-000000000003";
const TEMPLATE_ID = "00000000-0000-4000-8000-000000000004";
const TEMPLATE_KEY =
  "templates/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000005.png";

const CATEGORY_ID = "00000000-0000-4000-8000-000000000001";
const PRODUCT_ID = "00000000-0000-4000-8000-000000000002";
const TIMESTAMP = "2026-06-15T14:30:00.000Z";

const sampleCategory = {
  id: CATEGORY_ID,
  slug: "canvas-wall-art",
  name: "Canvas & Wall Art",
  description: "Wall prints",
  sortOrder: 0,
  active: true,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const sampleProductSummary = {
  id: PRODUCT_ID,
  slug: "classic-canvas",
  name: "Classic Canvas",
  productType: "canvas",
  purchaseMode: "buy",
  category: {
    id: CATEGORY_ID,
    slug: "canvas-wall-art",
    name: "Canvas & Wall Art",
  },
  sortOrder: 0,
  active: false,
  imageCount: 0,
  activeSizeCount: 0,
  fromPriceUsdCents: null,
  currency: "USD",
  compareAtEnabled: false,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const sampleProductDetail = {
  id: PRODUCT_ID,
  slug: "classic-canvas",
  name: "Classic Canvas",
  description: "Printed on canvas",
  productType: "canvas",
  purchaseMode: "buy",
  category: {
    id: CATEGORY_ID,
    slug: "canvas-wall-art",
    name: "Canvas & Wall Art",
  },
  sortOrder: 0,
  active: false,
  compareAtEnabled: false,
  imageKeys: [],
  images: [],
  sizes: [],
  templates: [],
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("admin catalogue API client", () => {
  test("lists categories with no-store and same-origin credentials", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ categories: [sampleCategory] }));

    const result = await listAdminCategories({ fetchImpl: mockFetch });
    const [url, init] = mockFetch.mock.calls[0] ?? [];
    expect(url).toBe("/api/admin/categories");
    expect(init).toMatchObject({
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
    });
    expect(result).toEqual({ ok: true, data: [sampleCategory] });
  });

  test("updates a category with JSON body and expectedUpdatedAt", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(sampleCategory));

    const result = await updateAdminCategory(
      CATEGORY_ID,
      { name: "Updated Wall Art", expectedUpdatedAt: TIMESTAMP },
      { fetchImpl: mockFetch },
    );

    const [url, init] = mockFetch.mock.calls[0] ?? [];
    expect(url).toBe(`/api/admin/categories/${CATEGORY_ID}`);
    expect(init?.method).toBe("PATCH");
    expect(init?.cache).toBe("no-store");
    expect(init?.credentials).toBe("same-origin");
    expect(init?.headers).toEqual({
      Accept: "application/json",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      name: "Updated Wall Art",
      expectedUpdatedAt: TIMESTAMP,
    });
    expect(result).toEqual({ ok: true, data: sampleCategory });
  });

  test("lists products with only API-supported query params", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ products: [sampleProductSummary] }));

    const result = await listAdminProducts(
      { category: "canvas-wall-art", status: "archived" },
      { fetchImpl: mockFetch },
    );

    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "/api/admin/products?category=canvas-wall-art&status=archived",
    );
    expect(result).toEqual({ ok: true, data: [sampleProductSummary] });
  });

  test("creates a product and validates 201 AdminProductDetail response", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(sampleProductDetail, 201));

    const result = await createAdminProduct(
      {
        categoryId: CATEGORY_ID,
        slug: "classic-canvas",
        name: "Classic Canvas",
        description: "Printed on canvas",
        productType: "canvas",
        purchaseMode: "buy",
        sortOrder: 0,
      },
      { fetchImpl: mockFetch },
    );

    const [url, init] = mockFetch.mock.calls[0] ?? [];
    expect(url).toBe("/api/admin/products");
    expect(init?.method).toBe("POST");
    expect(result).toEqual({ ok: true, data: sampleProductDetail });
  });

  test("fetches and patches one product by encoded id", async () => {
    const getFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(sampleProductDetail));
    expect(await getAdminProduct(PRODUCT_ID, { fetchImpl: getFetch })).toEqual({
      ok: true,
      data: sampleProductDetail,
    });
    expect(getFetch.mock.calls[0]?.[0]).toBe(
      `/api/admin/products/${PRODUCT_ID}`,
    );

    const patchFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(sampleProductDetail));
    const patched = await updateAdminProduct(
      PRODUCT_ID,
      { active: true, expectedUpdatedAt: TIMESTAMP },
      { fetchImpl: patchFetch },
    );
    expect(patchFetch.mock.calls[0]?.[0]).toBe(
      `/api/admin/products/${PRODUCT_ID}`,
    );
    expect(patched).toEqual({ ok: true, data: sampleProductDetail });
  });

  test.each([
    [401, "unauthenticated"],
    [403, "forbidden"],
    [404, "not_found"],
    [409, "stale_write"],
    [409, "slug_taken"],
    [429, "rate_limited"],
    [500, "internal_error"],
    [503, "service_unavailable"],
  ] as const)(
    "maps HTTP %i error envelope (%s) to safe typed error without leaking raw message",
    async (status, code) => {
      const mockFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          jsonResponse(
            { error: { code, message: "secret-db-detail@example.test" } },
            status,
          ),
        );

      const result = await listAdminCategories({ fetchImpl: mockFetch });
      expect(result.ok).toBe(false);
      if (!result.ok && !result.aborted) {
        expect(result.error.code).toBe(code);
        expect(result.error.status).toBe(status);
        expect(result.error.message).not.toContain("secret-db-detail");
      } else {
        throw new Error("Expected non-aborted error result.");
      }
    },
  );

  test.each([
    [
      409,
      "rule_violation",
      "Cannot archive a category that has active products.",
    ],
    [409, "label_taken", "That label is already in use for this product."],
    [409, "name_taken", "That category name is already in use."],
    [
      400,
      "invalid_input",
      "Category name must be between 1 and 120 characters.",
    ],
  ] as const)(
    "preserves valid server message for HTTP %i (%s)",
    async (status, code, serverMessage) => {
      const mockFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          jsonResponse({ error: { code, message: serverMessage } }, status),
        );
      const result = await listAdminCategories({ fetchImpl: mockFetch });
      expect(result.ok).toBe(false);
      if (!result.ok && !result.aborted) {
        expect(result.error.code).toBe(code);
        expect(result.error.status).toBe(status);
        expect(result.error.message).toBe(serverMessage);
      } else {
        throw new Error("Expected non-aborted error result.");
      }
    },
  );

  test("falls back to fixed message for missing, malformed, stack-trace, or unknown-code errors", async () => {
    const cases: Array<{
      body: unknown;
      status: number;
      expectedCode: string;
      forbidden: string;
    }> = [
      {
        body: { error: { code: "rule_violation" } },
        status: 409,
        expectedCode: "rule_violation",
        forbidden: "undefined",
      },
      {
        body: { error: { code: "name_taken", message: "   " } },
        status: 409,
        expectedCode: "name_taken",
        forbidden: "   ",
      },
      {
        body: {
          error: { code: "label_taken", message: "<script>alert(1)</script>" },
        },
        status: 409,
        expectedCode: "label_taken",
        forbidden: "<script>",
      },
      {
        body: {
          error: {
            code: "invalid_input",
            message: "TypeError: boom\n    at handler (route.ts:12:3)",
          },
        },
        status: 400,
        expectedCode: "invalid_input",
        forbidden: "route.ts",
      },
      {
        body: {
          error: {
            code: "secret_unknown_code",
            message: "raw postgres stack trace",
          },
        },
        status: 500,
        expectedCode: "internal_error",
        forbidden: "secret_unknown_code",
      },
    ];

    for (const item of cases) {
      const mockFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValue(jsonResponse(item.body, item.status));
      const result = await listAdminCategories({ fetchImpl: mockFetch });
      expect(result.ok).toBe(false);
      if (!result.ok && !result.aborted) {
        expect(result.error.code).toBe(item.expectedCode);
        expect(result.error.message.length).toBeGreaterThan(0);
        expect(result.error.message).not.toContain(item.forbidden);
        expect(result.error.message).not.toContain("raw postgres");
      } else {
        throw new Error("Expected non-aborted error result.");
      }
    }
  });

  test("maps malformed JSON, schema mismatch, network failure, and abort safely", async () => {
    const badJson = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("{oops", { status: 200 }));
    const jsonRes = await listAdminCategories({ fetchImpl: badJson });
    expect(jsonRes.ok).toBe(false);
    if (!jsonRes.ok && !jsonRes.aborted) {
      expect(jsonRes.error.code).toBe("internal_error");
    } else {
      throw new Error("Expected non-aborted error result.");
    }

    const badSchema = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ categories: "nope" }, 200));
    const schemaRes = await listAdminCategories({ fetchImpl: badSchema });
    expect(schemaRes.ok).toBe(false);
    if (!schemaRes.ok && !schemaRes.aborted) {
      expect(schemaRes.error.code).toBe("internal_error");
    } else {
      throw new Error("Expected non-aborted error result.");
    }

    const netErr = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("network down"));
    const netRes = await listAdminCategories({ fetchImpl: netErr });
    expect(netRes.ok).toBe(false);
    if (!netRes.ok && !netRes.aborted) {
      expect(netRes.error.code).toBe("network_error");
    } else {
      throw new Error("Expected non-aborted error result.");
    }

    const abortErr = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new DOMException("Aborted", "AbortError"));
    const abortRes = await listAdminCategories({ fetchImpl: abortErr });
    expect(abortRes).toEqual({ ok: false, aborted: true });
  });

  test("uploads gallery image as multipart FormData without manual Content-Type", async () => {
    const updatedProduct = {
      ...sampleProductDetail,
      updatedAt: "2026-06-15T15:00:00.000Z",
      imageKeys: [
        "products/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000009.webp",
      ],
      images: [
        {
          key: "products/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000009.webp",
          url: "https://storage.invalid/product.webp",
        },
      ],
    };
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(updatedProduct, 201));
    const file = new File(["bytes"], "photo.png", { type: "image/png" });

    const res = await uploadGalleryImage(PRODUCT_ID, file, {
      fetchImpl: mockFetch,
    });
    const [url, init] = mockFetch.mock.calls[0] ?? [];
    expect(url).toBe(`/api/admin/products/${PRODUCT_ID}/images`);
    expect(init?.method).toBe("POST");
    expect(init?.cache).toBe("no-store");
    expect(init?.credentials).toBe("same-origin");
    expect(init?.headers).toEqual({ Accept: "application/json" });
    expect(init?.body).toBeInstanceOf(FormData);
    const body = init?.body as FormData;
    expect(body.get("purpose")).toBe("gallery");
    expect(body.get("file")).toBe(file);
    expect(res).toEqual({ ok: true, data: updatedProduct });
  });

  test("uploads template image and parses width, height, and downscaled flag", async () => {
    const uploadResponse = {
      key: TEMPLATE_KEY,
      url: "https://storage.invalid/template.png",
      width: 2400,
      height: 1600,
      downscaled: true,
    };
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(uploadResponse, 201));
    const file = new File(["bytes"], "tpl.png", { type: "image/png" });

    const res = await uploadTemplateImage(PRODUCT_ID, file, {
      fetchImpl: mockFetch,
    });
    const body = mockFetch.mock.calls[0]?.[1]?.body as FormData;
    expect(body.get("purpose")).toBe("template");
    expect(res).toEqual({ ok: true, data: uploadResponse });
  });

  test("creates and updates sizes via exact endpoints", async () => {
    const sampleSize = {
      id: SIZE_ID,
      label: "12 x 16 in",
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
      compareAtPriceUsdCents: 6900,
      currency: "USD",
      attributes: { finish: "Matte" },
      sortOrder: 0,
      active: true,
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    };

    const createFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(sampleSize, 201));
    expect(
      await createAdminSize(
        PRODUCT_ID,
        {
          label: "12 x 16 in",
          widthIn: 12,
          heightIn: 16,
          priceUsdCents: 4900,
          compareAtPriceUsdCents: 6900,
          attributes: { finish: "Matte" },
        },
        { fetchImpl: createFetch },
      ),
    ).toEqual({ ok: true, data: sampleSize });
    expect(createFetch.mock.calls[0]?.[0]).toBe(
      `/api/admin/products/${PRODUCT_ID}/sizes`,
    );

    const patchFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(sampleSize, 200));
    expect(
      await updateAdminSize(
        PRODUCT_ID,
        SIZE_ID,
        { priceUsdCents: 5200, expectedUpdatedAt: TIMESTAMP },
        { fetchImpl: patchFetch },
      ),
    ).toEqual({ ok: true, data: sampleSize });
    expect(patchFetch.mock.calls[0]?.[0]).toBe(
      `/api/admin/products/${PRODUCT_ID}/sizes/${SIZE_ID}`,
    );
  });

  test("creates and updates templates via exact endpoints", async () => {
    const sampleTemplate = {
      id: TEMPLATE_ID,
      sizeId: null,
      variantLabel: "Gallery wrap",
      templateImageKey: TEMPLATE_KEY,
      templateImageUrl: "https://storage.invalid/template.png",
      printArea: { x: 10, y: 20, width: 1200, height: 1600 },
      bleedPx: 30,
      edgeMode: "wrap",
      thicknessMm: 38,
      material: "canvas",
      sortOrder: 0,
      active: true,
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    };

    const createFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(sampleTemplate, 201));
    expect(
      await createAdminTemplate(
        PRODUCT_ID,
        {
          variantLabel: "Gallery wrap",
          templateImageKey: TEMPLATE_KEY,
          printArea: { x: 10, y: 20, width: 1200, height: 1600 },
          bleedPx: 30,
          edgeMode: "wrap",
        },
        { fetchImpl: createFetch },
      ),
    ).toEqual({ ok: true, data: sampleTemplate });
    expect(createFetch.mock.calls[0]?.[0]).toBe(
      `/api/admin/products/${PRODUCT_ID}/templates`,
    );

    const patchFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(sampleTemplate, 200));
    expect(
      await updateAdminTemplate(
        PRODUCT_ID,
        TEMPLATE_ID,
        { active: false, expectedUpdatedAt: TIMESTAMP },
        { fetchImpl: patchFetch },
      ),
    ).toEqual({ ok: true, data: sampleTemplate });
    expect(patchFetch.mock.calls[0]?.[0]).toBe(
      `/api/admin/products/${PRODUCT_ID}/templates/${TEMPLATE_ID}`,
    );
  });
});
