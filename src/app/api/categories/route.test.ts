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

const category = {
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
    {
      slug: "sample-statue",
      name: "Sample statue",
      purchaseMode: "quote",
      imageUrl: null,
      fromPriceUsdCents: null,
      currency: "USD",
    },
  ],
};

beforeEach(() => {
  service.listCategories.mockResolvedValue([category]);
});

describe("GET /api/categories", () => {
  test("returns 200 with the contract shape", async () => {
    const response = await GET(new Request("http://localhost/api/categories"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ categories: [category] });
  });

  test("returns an empty list when there are no categories", async () => {
    service.listCategories.mockResolvedValue([]);
    const response = await GET(new Request("http://localhost/api/categories"));
    expect(await response.json()).toEqual({ categories: [] });
  });

  test("strips internal fields a service result might carry", async () => {
    service.listCategories.mockResolvedValue([
      {
        ...category,
        id: "x",
        active: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        products: category.products.map((product) => ({
          ...product,
          active: true,
          imageKeys: ["k"],
        })),
      },
    ]);
    const response = await GET(new Request("http://localhost/api/categories"));
    expect(await response.json()).toEqual({ categories: [category] });
  });

  test("never calls an authentication or authorization guard", async () => {
    await GET(new Request("http://localhost/api/categories"));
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
    service.listCategories.mockRejectedValue(new Error("secret@example.test"));
    const response = await GET(new Request("http://localhost/api/categories"));
    expect(response.status).toBe(500);
    const text = JSON.stringify(await response.json());
    expect(text).toContain("internal_error");
    expect(text).not.toContain("secret@example.test");
  });

  test("answers a safe 500 when the service result breaks the output schema", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    service.listCategories.mockResolvedValue([{ slug: 1 }]);
    const response = await GET(new Request("http://localhost/api/categories"));
    expect(response.status).toBe(500);
  });

  test("maps a typed not_found to 404", async () => {
    service.listCategories.mockRejectedValue(new CatalogError("not_found"));
    const response = await GET(new Request("http://localhost/api/categories"));
    expect(response.status).toBe(404);
  });
});
