import { beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/server/auth/errors";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";

vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
const guards = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireStaffOrAdmin: vi.fn(),
}));
vi.mock("@/server/auth/guards", () => guards);
const service = vi.hoisted(() => ({ updateAdminSize: vi.fn() }));
vi.mock("@/server/services/admin-catalog/sizes", () => service);

const { PATCH, ...others } = await import("./route");

const stamp = "2026-01-02T03:04:05.678Z";
const productId = "11111111-1111-4111-8111-111111111111";
const sizeId = "22222222-2222-4222-8222-222222222222";
const size = {
  id: sizeId,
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
const admin = { role: "admin", adminUserId: "a", actor: { kind: "admin" } };
const context = (id = productId, child = sizeId) => ({
  params: Promise.resolve({ id, sizeId: child }),
});
const body = { priceUsdCents: 5100, expectedUpdatedAt: stamp };

function patch(
  payload: unknown,
  init: { origin?: string | null; contentType?: string } = {},
) {
  const headers = new Headers({
    "content-type": init.contentType ?? "application/json",
  });
  if (init.origin !== null)
    headers.set("origin", init.origin ?? "https://store.invalid");
  return new Request(
    `https://store.invalid/api/admin/products/${productId}/sizes/${sizeId}`,
    {
      method: "PATCH",
      headers,
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  guards.requireAdmin.mockResolvedValue(admin);
  service.updateAdminSize.mockResolvedValue(size);
});

describe("PATCH /api/admin/products/[id]/sizes/[sizeId]", () => {
  test("admin edits: 200 with the size", async () => {
    const response = await PATCH(patch(body), context());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(size);
    expect(service.updateAdminSize).toHaveBeenCalledWith(
      admin,
      productId,
      sizeId,
      { priceUsdCents: 5100 },
      stamp,
    );
  });

  test("401 and 403 come first and the body is never read", async () => {
    guards.requireAdmin.mockRejectedValueOnce(new UnauthenticatedError());
    const request = patch(body);
    expect((await PATCH(request, context())).status).toBe(401);
    expect(request.bodyUsed).toBe(false);
    guards.requireAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await PATCH(patch(body), context())).status).toBe(403);
    expect(service.updateAdminSize).not.toHaveBeenCalled();
  });

  test("cross-origin is 403 before the body is read", async () => {
    const request = patch(body, { origin: "https://evil.invalid" });
    expect((await PATCH(request, context())).status).toBe(403);
    expect(request.bodyUsed).toBe(false);
    expect((await PATCH(patch(body, { origin: null }), context())).status).toBe(
      403,
    );
    expect(service.updateAdminSize).not.toHaveBeenCalled();
  });

  test("a malformed product or size id is 404", async () => {
    expect((await PATCH(patch(body), context("nope"))).status).toBe(404);
    expect((await PATCH(patch(body), context(productId, "nope"))).status).toBe(
      404,
    );
    expect(service.updateAdminSize).not.toHaveBeenCalled();
  });

  test.each([
    [{ expectedUpdatedAt: stamp }],
    [{ priceUsdCents: 5100 }],
    [{ ...body, priceUsdCents: 1_000_001 }],
    [{ ...body, productId }],
  ])("answers 400 for %j", async (payload) => {
    expect((await PATCH(patch(payload), context())).status).toBe(400);
    expect(service.updateAdminSize).not.toHaveBeenCalled();
  });

  test("415 for a wrong Content-Type", async () => {
    expect(
      (await PATCH(patch(body, { contentType: "text/plain" }), context()))
        .status,
    ).toBe(415);
  });

  test.each([
    ["stale_write", 409],
    ["rule_violation", 409],
    ["label_taken", 409],
    ["not_found", 404],
  ] as const)("maps %s to %i", async (code, status) => {
    service.updateAdminSize.mockRejectedValueOnce(new AdminCatalogError(code));
    const response = await PATCH(patch(body), context());
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  });

  test("exports only PATCH", () => {
    expect(Object.keys(others)).toEqual([]);
  });
});
