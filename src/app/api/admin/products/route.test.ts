import { beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/server/auth/errors";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";

vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
const guards = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireStaffOrAdmin: vi.fn(),
}));
vi.mock("@/server/auth/guards", () => guards);
const service = vi.hoisted(() => ({
  listAdminProducts: vi.fn(),
  createAdminProduct: vi.fn(),
}));
vi.mock("@/server/services/admin-catalog/products", () => service);

const { GET, POST, ...others } = await import("./route");

const stamp = "2026-01-02T03:04:05.678Z";
const productId = "11111111-1111-4111-8111-111111111111";
const category = {
  id: "c47e9000-0000-4000-8000-000000000001",
  slug: "canvas-wall-art",
  name: "Canvas",
};
const summary = {
  id: productId,
  slug: "sample",
  name: "Sample",
  productType: "canvas",
  purchaseMode: "buy",
  category,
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
const detail = {
  id: productId,
  slug: "sample",
  name: "Sample",
  description: "",
  productType: "canvas",
  purchaseMode: "buy",
  category,
  sortOrder: 0,
  active: false,
  compareAtEnabled: false,
  imageKeys: [],
  images: [],
  sizes: [],
  templates: [],
  createdAt: stamp,
  updatedAt: stamp,
};
const admin = { role: "admin", adminUserId: "a", actor: { kind: "admin" } };
const staff = { role: "staff", adminUserId: "s", actor: { kind: "staff" } };
const body = {
  categoryId: category.id,
  slug: "sample",
  name: "Sample",
  description: "",
  productType: "canvas",
};

function post(
  payload: unknown,
  init: { origin?: string | null; contentType?: string } = {},
) {
  const headers = new Headers({
    "content-type": init.contentType ?? "application/json",
  });
  if (init.origin !== null)
    headers.set("origin", init.origin ?? "https://store.invalid");
  return new Request("https://store.invalid/api/admin/products", {
    method: "POST",
    headers,
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}
const get = (query = "") =>
  new Request(`https://store.invalid/api/admin/products${query}`);

beforeEach(() => {
  vi.clearAllMocks();
  guards.requireAdmin.mockResolvedValue(admin);
  guards.requireStaffOrAdmin.mockResolvedValue(staff);
  service.listAdminProducts.mockResolvedValue([summary]);
  service.createAdminProduct.mockResolvedValue(detail);
});

describe("GET /api/admin/products", () => {
  test("staff can list; defaults status to all", async () => {
    const response = await GET(get());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ products: [summary] });
    expect(guards.requireStaffOrAdmin).toHaveBeenCalledOnce();
    expect(service.listAdminProducts).toHaveBeenCalledWith(staff, {
      status: "all",
    });
  });

  test("passes category and status filters", async () => {
    await GET(get("?category=canvas-wall-art&status=active"));
    expect(service.listAdminProducts).toHaveBeenCalledWith(staff, {
      category: "canvas-wall-art",
      status: "active",
    });
  });

  test.each([
    "?page=2",
    "?category=a&category=b",
    "?status=active&status=all",
    "?category=Bad%20Slug",
    "?status=deleted",
  ])("answers 400 for %s", async (query) => {
    const response = await GET(get(query));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "invalid_input" },
    });
    expect(service.listAdminProducts).not.toHaveBeenCalled();
  });

  test("answers 401 and 403 from the guard before the service", async () => {
    guards.requireStaffOrAdmin.mockRejectedValueOnce(
      new UnauthenticatedError(),
    );
    expect((await GET(get())).status).toBe(401);
    guards.requireStaffOrAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await GET(get("?bogus=1"))).status).toBe(403);
    expect(service.listAdminProducts).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/products", () => {
  test("admin creates a product: 201 with the detail", async () => {
    const response = await POST(post(body));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(detail);
    expect(guards.requireAdmin).toHaveBeenCalledOnce();
    expect(service.createAdminProduct).toHaveBeenCalledWith(admin, body);
  });

  test("accepts purchaseMode quote", async () => {
    await POST(post({ ...body, purchaseMode: "quote" }));
    expect(service.createAdminProduct).toHaveBeenCalledWith(admin, {
      ...body,
      purchaseMode: "quote",
    });
  });

  test.each([
    ["active", true],
    ["imageKeys", []],
    ["id", productId],
    ["currency", "USD"],
    ["createdAt", stamp],
    ["purchaseMode", "rent"],
  ])("answers 400 for %s", async (key, value) => {
    const response = await POST(post({ ...body, [key]: value }));
    expect(response.status).toBe(400);
    expect(service.createAdminProduct).not.toHaveBeenCalled();
  });

  test("401 and 403 come before the body is read", async () => {
    for (const error of [new UnauthenticatedError(), new ForbiddenError()]) {
      guards.requireAdmin.mockRejectedValueOnce(error);
      const request = post(body);
      const response = await POST(request);
      expect(response.status).toBe(error instanceof ForbiddenError ? 403 : 401);
      expect(request.bodyUsed).toBe(false);
    }
    expect(service.createAdminProduct).not.toHaveBeenCalled();
  });

  test("staff get 403 and the service is not called", async () => {
    guards.requireAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await POST(post(body))).status).toBe(403);
    expect(service.createAdminProduct).not.toHaveBeenCalled();
  });

  test.each([
    ["https://evil.invalid"],
    ["null"],
    ["http://store.invalid"],
    [null],
  ])(
    "cross-origin or missing Origin %s answers 403 before the body is read",
    async (origin) => {
      const request = post(body, { origin });
      const response = await POST(request);
      expect(response.status).toBe(403);
      expect(request.bodyUsed).toBe(false);
      expect(service.createAdminProduct).not.toHaveBeenCalled();
    },
  );

  test("wrong Content-Type answers 415 and bad JSON answers 400", async () => {
    expect((await POST(post(body, { contentType: "text/plain" }))).status).toBe(
      415,
    );
    expect((await POST(post("{nope"))).status).toBe(400);
  });

  test("maps service errors: slug_taken is 409", async () => {
    service.createAdminProduct.mockRejectedValueOnce(
      new AdminCatalogError("slug_taken"),
    );
    const response = await POST(post(body));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "slug_taken" },
    });
  });

  test("a service failure is a safe 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    service.createAdminProduct.mockRejectedValueOnce(new Error("a@b.test"));
    const response = await POST(post(body));
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("a@b.test");
  });

  test("exports only GET and POST: no PATCH, PUT or DELETE", () => {
    expect(Object.keys(others)).toEqual([]);
  });
});
