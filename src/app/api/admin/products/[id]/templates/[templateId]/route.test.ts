import { beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/server/auth/errors";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";

vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
const guards = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireStaffOrAdmin: vi.fn(),
}));
vi.mock("@/server/auth/guards", () => guards);
const service = vi.hoisted(() => ({ updateAdminTemplate: vi.fn() }));
vi.mock("@/server/services/admin-catalog/templates", () => service);

const { PATCH, ...others } = await import("./route");

const stamp = "2026-01-02T03:04:05.678Z";
const productId = "11111111-1111-4111-8111-111111111111";
const templateId = "55555555-5555-4555-8555-555555555555";
const imageKey = `templates/${productId}/44444444-4444-4444-8444-444444444444.png`;
const template = {
  id: templateId,
  sizeId: null,
  variantLabel: "Standard",
  templateImageKey: imageKey,
  templateImageUrl: `https://storage.invalid/${imageKey}`,
  printArea: { x: 0, y: 0, width: 1200, height: 1600 },
  bleedPx: 30,
  edgeMode: "wrap",
  thicknessMm: null,
  material: null,
  sortOrder: 0,
  active: true,
  createdAt: stamp,
  updatedAt: stamp,
};
const admin = { role: "admin", adminUserId: "a", actor: { kind: "admin" } };
function request(
  method: string,
  url: string,
  payload: unknown,
  init: { origin?: string | null; contentType?: string } = {},
) {
  const headers = new Headers({
    "content-type": init.contentType ?? "application/json",
  });
  if (init.origin !== null)
    headers.set("origin", init.origin ?? "https://store.invalid");
  return new Request(url, {
    method,
    headers,
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

const url = `https://store.invalid/api/admin/products/${productId}/templates/${templateId}`;
const context = (id = productId, child = templateId) => ({
  params: Promise.resolve({ id, templateId: child }),
});
const body = { bleedPx: 40, expectedUpdatedAt: stamp };
const patch = (payload: unknown, init = {}) =>
  request("PATCH", url, payload, init);

beforeEach(() => {
  vi.clearAllMocks();
  guards.requireAdmin.mockResolvedValue(admin);
  service.updateAdminTemplate.mockResolvedValue(template);
});

describe("PATCH /api/admin/products/[id]/templates/[templateId]", () => {
  test("admin edits: 200 with the template", async () => {
    const response = await PATCH(patch(body), context());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(template);
    expect(service.updateAdminTemplate).toHaveBeenCalledWith(
      admin,
      productId,
      templateId,
      { bleedPx: 40 },
      stamp,
    );
  });

  test("401 and 403 come first and the body is never read", async () => {
    guards.requireAdmin.mockRejectedValueOnce(new UnauthenticatedError());
    const unauthenticated = patch(body);
    expect((await PATCH(unauthenticated, context())).status).toBe(401);
    expect(unauthenticated.bodyUsed).toBe(false);
    guards.requireAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await PATCH(patch(body), context())).status).toBe(403);
    expect(service.updateAdminTemplate).not.toHaveBeenCalled();
  });

  test("cross-origin is 403 before the body is read", async () => {
    const cross = patch(body, { origin: "https://evil.invalid" });
    expect((await PATCH(cross, context())).status).toBe(403);
    expect(cross.bodyUsed).toBe(false);
    expect((await PATCH(patch(body, { origin: null }), context())).status).toBe(
      403,
    );
  });

  test("a malformed product or template id is 404", async () => {
    expect((await PATCH(patch(body), context("nope"))).status).toBe(404);
    expect((await PATCH(patch(body), context(productId, "nope"))).status).toBe(
      404,
    );
    expect(service.updateAdminTemplate).not.toHaveBeenCalled();
  });

  test("active: false archives", async () => {
    await PATCH(patch({ active: false, expectedUpdatedAt: stamp }), context());
    expect(service.updateAdminTemplate).toHaveBeenCalledWith(
      admin,
      productId,
      templateId,
      { active: false },
      stamp,
    );
  });

  test.each([
    [{ expectedUpdatedAt: stamp }],
    [{ bleedPx: 40 }],
    [{ ...body, bleedPx: 301 }],
    [{ ...body, edgeMode: null }],
    [{ ...body, productId }],
    [
      {
        ...body,
        templateImageKey: `templates/33333333-3333-4333-8333-333333333333/44444444-4444-4444-8444-444444444444.png`,
      },
    ],
  ])("answers 400 for %j", async (payload) => {
    expect((await PATCH(patch(payload), context())).status).toBe(400);
    expect(service.updateAdminTemplate).not.toHaveBeenCalled();
  });

  test("415 for a wrong Content-Type", async () => {
    expect(
      (await PATCH(patch(body, { contentType: "text/plain" }), context()))
        .status,
    ).toBe(415);
  });

  test.each([
    ["stale_write", 409],
    ["label_taken", 409],
    ["rule_violation", 409],
    ["invalid_input", 400],
    ["not_found", 404],
  ] as const)("maps %s to %i", async (code, status) => {
    service.updateAdminTemplate.mockRejectedValueOnce(
      new AdminCatalogError(code),
    );
    const response = await PATCH(patch(body), context());
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  });

  test("exports only PATCH", () => {
    expect(Object.keys(others)).toEqual([]);
  });
});
