import { beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/server/auth/errors";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";

vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
const guards = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireStaffOrAdmin: vi.fn(),
}));
vi.mock("@/server/auth/guards", () => guards);
const service = vi.hoisted(() => ({ createAdminSize: vi.fn() }));
vi.mock("@/server/services/admin-catalog/sizes", () => service);

const { POST, ...others } = await import("./route");

const stamp = "2026-01-02T03:04:05.678Z";
const productId = "11111111-1111-4111-8111-111111111111";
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
const admin = { role: "admin", adminUserId: "a", actor: { kind: "admin" } };
const context = (id = productId) => ({ params: Promise.resolve({ id }) });
const body = {
  label: "12 x 16 in",
  widthIn: 12,
  heightIn: 16,
  priceUsdCents: 4900,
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
  return new Request(
    `https://store.invalid/api/admin/products/${productId}/sizes`,
    {
      method: "POST",
      headers,
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  guards.requireAdmin.mockResolvedValue(admin);
  service.createAdminSize.mockResolvedValue(size);
});

describe("POST /api/admin/products/[id]/sizes", () => {
  test("admin creates: 201 with the size", async () => {
    const response = await POST(post(body), context());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(size);
    expect(service.createAdminSize).toHaveBeenCalledWith(
      admin,
      productId,
      body,
    );
  });

  test("401 and 403 come first and the body is never read", async () => {
    guards.requireAdmin.mockRejectedValueOnce(new UnauthenticatedError());
    const request = post(body);
    expect((await POST(request, context())).status).toBe(401);
    expect(request.bodyUsed).toBe(false);
    guards.requireAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await POST(post(body), context())).status).toBe(403);
    expect(service.createAdminSize).not.toHaveBeenCalled();
  });

  test("cross-origin or missing Origin is 403 before the body is read", async () => {
    const request = post(body, { origin: "https://evil.invalid" });
    expect((await POST(request, context())).status).toBe(403);
    expect(request.bodyUsed).toBe(false);
    expect((await POST(post(body, { origin: null }), context())).status).toBe(
      403,
    );
    expect(service.createAdminSize).not.toHaveBeenCalled();
  });

  test("a malformed product id is 404 before the body is parsed", async () => {
    expect((await POST(post("{nope"), context("nope"))).status).toBe(404);
  });

  test("415 for a wrong Content-Type and 413 for a body over 64 KB", async () => {
    expect(
      (await POST(post(body, { contentType: "text/plain" }), context())).status,
    ).toBe(415);
    const big = { ...body, label: "x".repeat(70_000) };
    expect((await POST(post(big), context())).status).toBe(413);
  });

  test.each([
    [{ ...body, priceUsdCents: 0 }],
    [{ ...body, currency: "USD" }],
    [{ ...body, attributes: { Bad: "x" } }],
    ["{nope"],
  ])("answers 400 for %j", async (payload) => {
    expect((await POST(post(payload), context())).status).toBe(400);
    expect(service.createAdminSize).not.toHaveBeenCalled();
  });

  test.each([
    ["rule_violation", 409],
    ["label_taken", 409],
    ["not_found", 404],
  ] as const)("maps %s to %i", async (code, status) => {
    service.createAdminSize.mockRejectedValueOnce(new AdminCatalogError(code));
    const response = await POST(post(body), context());
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  });

  test("exports only POST", () => {
    expect(Object.keys(others)).toEqual([]);
  });
});
