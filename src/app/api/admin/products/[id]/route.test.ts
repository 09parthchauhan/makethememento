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
  getAdminProduct: vi.fn(),
  updateAdminProduct: vi.fn(),
}));
vi.mock("@/server/services/admin-catalog/products", () => service);

const { GET, PATCH, ...others } = await import("./route");

const stamp = "2026-01-02T03:04:05.678Z";
const productId = "11111111-1111-4111-8111-111111111111";
const detail = {
  id: productId,
  slug: "sample",
  name: "Sample",
  description: "",
  productType: "canvas",
  purchaseMode: "quote",
  category: {
    id: "c47e9000-0000-4000-8000-000000000001",
    slug: "canvas-wall-art",
    name: "Canvas",
  },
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
const context = (id = productId) => ({ params: Promise.resolve({ id }) });

function patch(
  payload: unknown,
  init: { origin?: string | null; contentType?: string } = {},
) {
  const headers = new Headers({
    "content-type": init.contentType ?? "application/json",
  });
  if (init.origin !== null)
    headers.set("origin", init.origin ?? "https://store.invalid");
  return new Request(`https://store.invalid/api/admin/products/${productId}`, {
    method: "PATCH",
    headers,
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}
const get = () =>
  new Request(`https://store.invalid/api/admin/products/${productId}`);

beforeEach(() => {
  vi.clearAllMocks();
  guards.requireAdmin.mockResolvedValue(admin);
  guards.requireStaffOrAdmin.mockResolvedValue(staff);
  service.getAdminProduct.mockResolvedValue(detail);
  service.updateAdminProduct.mockResolvedValue(detail);
});

describe("GET /api/admin/products/[id]", () => {
  test("staff can read the detail", async () => {
    const response = await GET(get(), context());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(detail);
    expect(service.getAdminProduct).toHaveBeenCalledWith(staff, productId);
  });

  test("a malformed id is 404 and the service is not called", async () => {
    const response = await GET(get(), context("nope"));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: "not_found" },
    });
    expect(service.getAdminProduct).not.toHaveBeenCalled();
  });

  test("a missing product is 404; the guard answers 401 and 403 first", async () => {
    service.getAdminProduct.mockRejectedValueOnce(
      new AdminCatalogError("not_found"),
    );
    expect((await GET(get(), context())).status).toBe(404);
    guards.requireStaffOrAdmin.mockRejectedValueOnce(
      new UnauthenticatedError(),
    );
    expect((await GET(get(), context("nope"))).status).toBe(401);
    guards.requireStaffOrAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await GET(get(), context())).status).toBe(403);
  });
});

describe("PATCH /api/admin/products/[id]", () => {
  const body = { name: "Renamed", expectedUpdatedAt: stamp };

  test("admin edits: 200 with the detail", async () => {
    const response = await PATCH(patch(body), context());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(detail);
    expect(guards.requireAdmin).toHaveBeenCalledOnce();
    expect(service.updateAdminProduct).toHaveBeenCalledWith(
      admin,
      productId,
      { name: "Renamed" },
      stamp,
    );
  });

  test("staff get 403 and the service is not called", async () => {
    guards.requireAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await PATCH(patch(body), context())).status).toBe(403);
    expect(service.updateAdminProduct).not.toHaveBeenCalled();
  });

  test("401 and 403 come before the body is read", async () => {
    guards.requireAdmin.mockRejectedValueOnce(new UnauthenticatedError());
    const request = patch(body);
    expect((await PATCH(request, context())).status).toBe(401);
    expect(request.bodyUsed).toBe(false);
  });

  test("cross-origin answers 403 before the body is read", async () => {
    const request = patch(body, { origin: "https://evil.invalid" });
    expect((await PATCH(request, context())).status).toBe(403);
    expect(request.bodyUsed).toBe(false);
    expect((await PATCH(patch(body, { origin: null }), context())).status).toBe(
      403,
    );
    expect(service.updateAdminProduct).not.toHaveBeenCalled();
  });

  test("a malformed id is 404 before the body is parsed", async () => {
    expect((await PATCH(patch("{nope"), context("nope"))).status).toBe(404);
  });

  test.each([
    [{ name: "x" }],
    [{ expectedUpdatedAt: stamp }],
    [{ ...body, id: productId }],
    [{ ...body, imageKeys: ["a", "a"] }],
    [{ ...body, purchaseMode: "rent" }],
  ])("answers 400 for %j", async (payload) => {
    expect((await PATCH(patch(payload), context())).status).toBe(400);
    expect(service.updateAdminProduct).not.toHaveBeenCalled();
  });

  test("415 for a wrong Content-Type", async () => {
    expect(
      (await PATCH(patch(body, { contentType: "text/plain" }), context()))
        .status,
    ).toBe(415);
  });

  test.each(["stale_write", "rule_violation", "slug_taken"] as const)(
    "maps %s to 409",
    async (code) => {
      service.updateAdminProduct.mockRejectedValueOnce(
        new AdminCatalogError(code),
      );
      const response = await PATCH(patch(body), context());
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code } });
    },
  );

  test("exports only GET and PATCH: no POST, PUT or DELETE", () => {
    expect(Object.keys(others)).toEqual([]);
  });
});
