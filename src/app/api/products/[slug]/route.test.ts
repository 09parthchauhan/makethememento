import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, test, vi } from "vitest";

import { CatalogError } from "@/server/services/catalog-errors";

const guards = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireStaffOrAdmin: vi.fn(),
  requireCustomer: vi.fn(),
}));
vi.mock("@/server/auth/guards", () => guards);

const service = vi.hoisted(() => ({
  listCategories: vi.fn(),
  listProducts: vi.fn(),
  getProduct: vi.fn(),
}));
vi.mock("@/server/services/public-catalog", () => ({
  publicCatalog: () => service,
}));

const { GET, ...others } = await import("./route");

const detail = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "sample-canvas",
  name: "Sample canvas",
  description: "Synthetic",
  productType: "canvas",
  purchaseMode: "buy",
  category: { slug: "canvas-wall-art", name: "Canvas & Wall Art" },
  images: [],
  sizes: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      label: "12 x 16 in",
      attributes: { shape: "Circle" },
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
      currency: "USD",
    },
  ],
  variants: [
    { label: "Wall canvas", thicknessMm: 38, material: "canvas", sizeId: null },
  ],
  templates: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      sizeId: null,
      variantLabel: "Wall canvas",
      templateImageUrl: "https://storage.invalid/t.png",
      printArea: { x: 0, y: 0, width: 1200, height: 1600 },
      bleedPx: 30,
      edgeMode: "wrap",
      thicknessMm: 38,
      material: "canvas",
    },
  ],
};

const call = (slug: string) =>
  GET(new Request(`http://localhost/api/products/${slug}`), {
    params: Promise.resolve({ slug }),
  });

beforeEach(() => {
  service.getProduct.mockResolvedValue(detail);
});

describe("GET /api/products/[slug]", () => {
  test("returns 200 with one unwrapped product plus templates", async () => {
    const response = await call("sample-canvas");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(detail);
    expect(service.getProduct).toHaveBeenCalledExactlyOnceWith("sample-canvas");
  });

  test("strips internal fields a service result might carry", async () => {
    service.getProduct.mockResolvedValue({
      ...detail,
      active: true,
      imageKeys: ["k"],
      createdAt: "2026-01-01T00:00:00.000Z",
      templates: [
        { ...detail.templates[0], templateImageKey: "k", active: true },
      ],
    });
    const response = await call("sample-canvas");
    expect(await response.json()).toEqual(detail);
  });

  test("answers 404 not_found for an archived or unknown product", async () => {
    service.getProduct.mockRejectedValue(new CatalogError("not_found"));
    const response = await call("hidden-acrylic");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "not_found", message: expect.any(String) },
    });
  });

  test.each(["Bad_Slug", "a/b", "..", "UPPER", "-x", "a".repeat(201)])(
    "answers 404 not_found for the malformed slug %j without calling the service",
    async (slug) => {
      const response = await call(slug);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: { code: "not_found", message: expect.any(String) },
      });
      expect(service.getProduct).not.toHaveBeenCalled();
    },
  );

  test("never calls an authentication or authorization guard", async () => {
    await call("sample-canvas");
    expect(guards.requireAdmin).not.toHaveBeenCalled();
    expect(guards.requireStaffOrAdmin).not.toHaveBeenCalled();
    expect(guards.requireCustomer).not.toHaveBeenCalled();
  });

  test("does not import any guard module", () => {
    const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/server\/auth/);
  });

  test("exports only GET", () => {
    expect(Object.keys(others)).toEqual([]);
    expect(typeof GET).toBe("function");
  });

  test("answers a safe 500 when the service fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    service.getProduct.mockRejectedValue(new Error("db password"));
    const response = await call("sample-canvas");
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("db password");
  });
});
