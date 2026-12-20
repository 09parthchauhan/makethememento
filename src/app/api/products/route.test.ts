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

const product = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "sample-canvas",
  name: "Sample canvas",
  description: "Synthetic",
  productType: "canvas",
  purchaseMode: "buy",
  category: { slug: "canvas-wall-art", name: "Canvas & Wall Art" },
  images: [{ url: "https://storage.invalid/a.webp", alt: "Sample canvas" }],
  sizes: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      label: "12 x 16 in",
      attributes: {},
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
      currency: "USD",
    },
  ],
  variants: [],
};

const call = (query: string) =>
  GET(new Request(`http://localhost/api/products${query}`));

beforeEach(() => {
  service.listProducts.mockResolvedValue([product]);
});

describe("GET /api/products", () => {
  test("returns 200 with the contract shape and asks for the parsed category", async () => {
    const response = await call("?category=canvas-wall-art");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ products: [product] });
    expect(service.listProducts).toHaveBeenCalledExactlyOnceWith(
      "canvas-wall-art",
    );
  });

  test("never includes templates in the list", async () => {
    service.listProducts.mockResolvedValue([
      { ...product, templates: [{ id: "x" }], active: true, imageKeys: ["k"] },
    ]);
    const response = await call("?category=canvas-wall-art");
    expect(await response.json()).toEqual({ products: [product] });
  });

  test.each([
    ["a missing category", ""],
    ["an unknown category", "?category=gadgets"],
    ["an empty category", "?category="],
    [
      "a repeated category",
      "?category=canvas-wall-art&category=home-lifestyle",
    ],
    ["an unexpected parameter", "?category=canvas-wall-art&currency=USD"],
    ["a wrong-case slug", "?category=Canvas-Wall-Art"],
  ])("answers 400 invalid_input for %s", async (_label, query) => {
    const response = await call(query);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { code: "invalid_input", message: expect.any(String) },
    });
    expect(service.listProducts).not.toHaveBeenCalled();
  });

  test("answers 404 not_found when the service says the category is archived or unknown", async () => {
    service.listProducts.mockRejectedValue(new CatalogError("not_found"));
    const response = await call("?category=home-lifestyle");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "not_found", message: expect.any(String) },
    });
  });

  test("never calls an authentication or authorization guard", async () => {
    await call("?category=canvas-wall-art");
    await call("?category=bad");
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
    service.listProducts.mockRejectedValue(new Error("db password"));
    const response = await call("?category=canvas-wall-art");
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("db password");
  });
});
