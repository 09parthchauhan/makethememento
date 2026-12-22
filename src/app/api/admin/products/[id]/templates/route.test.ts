import { beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/server/auth/errors";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";

vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
const guards = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireStaffOrAdmin: vi.fn(),
}));
vi.mock("@/server/auth/guards", () => guards);
const service = vi.hoisted(() => ({ createAdminTemplate: vi.fn() }));
vi.mock("@/server/services/admin-catalog/templates", () => service);

const { POST, ...others } = await import("./route");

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

const url = `https://store.invalid/api/admin/products/${productId}/templates`;
const context = (id = productId) => ({ params: Promise.resolve({ id }) });
const body = {
  variantLabel: "Standard",
  templateImageKey: imageKey,
  printArea: { x: 0, y: 0, width: 1200, height: 1600 },
  bleedPx: 30,
  edgeMode: "wrap",
};
const post = (payload: unknown, init = {}) =>
  request("POST", url, payload, init);

beforeEach(() => {
  vi.clearAllMocks();
  guards.requireAdmin.mockResolvedValue(admin);
  service.createAdminTemplate.mockResolvedValue(template);
});

describe("POST /api/admin/products/[id]/templates", () => {
  test("admin creates: 201 with the template", async () => {
    const response = await POST(post(body), context());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(template);
    expect(service.createAdminTemplate).toHaveBeenCalledWith(
      admin,
      productId,
      body,
    );
  });

  test("401 and 403 come first and the body is never read", async () => {
    guards.requireAdmin.mockRejectedValueOnce(new UnauthenticatedError());
    const unauthenticated = post(body);
    expect((await POST(unauthenticated, context())).status).toBe(401);
    expect(unauthenticated.bodyUsed).toBe(false);
    guards.requireAdmin.mockRejectedValueOnce(new ForbiddenError());
    expect((await POST(post(body), context())).status).toBe(403);
    expect(service.createAdminTemplate).not.toHaveBeenCalled();
  });

  test("cross-origin or missing Origin is 403 before the body is read", async () => {
    const cross = post(body, { origin: "https://evil.invalid" });
    expect((await POST(cross, context())).status).toBe(403);
    expect(cross.bodyUsed).toBe(false);
    expect((await POST(post(body, { origin: null }), context())).status).toBe(
      403,
    );
  });

  test("a malformed product id is 404 before the body is parsed", async () => {
    expect((await POST(post("{nope"), context("nope"))).status).toBe(404);
  });

  test("415 for a wrong Content-Type and 413 for a body over 64 KB", async () => {
    expect(
      (await POST(post(body, { contentType: "text/plain" }), context())).status,
    ).toBe(415);
    expect(
      (await POST(post({ ...body, material: "x".repeat(70_000) }), context()))
        .status,
    ).toBe(413);
  });

  test("a template key for another product is 400", async () => {
    const foreign = {
      ...body,
      templateImageKey: `templates/33333333-3333-4333-8333-333333333333/44444444-4444-4444-8444-444444444444.png`,
    };
    expect((await POST(post(foreign), context())).status).toBe(400);
    expect(service.createAdminTemplate).not.toHaveBeenCalled();
  });

  test.each([
    [{ ...body, edgeMode: undefined }],
    [{ ...body, edgeMode: null }],
    [{ ...body, bleedPx: 301 }],
    [{ ...body, printArea: { x: 1201, y: 0, width: 1200, height: 1 } }],
    [{ ...body, printArea: { ...body.printArea, extra: 1 } }],
    [{ ...body, active: true }],
    ["{nope"],
  ])("answers 400 for %j", async (payload) => {
    expect((await POST(post(payload), context())).status).toBe(400);
    expect(service.createAdminTemplate).not.toHaveBeenCalled();
  });

  test.each([
    ["rule_violation", 409],
    ["label_taken", 409],
    ["invalid_input", 400],
    ["not_found", 404],
  ] as const)("maps %s to %i", async (code, status) => {
    service.createAdminTemplate.mockRejectedValueOnce(
      new AdminCatalogError(code),
    );
    const response = await POST(post(body), context());
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  });

  test("exports only POST", () => {
    expect(Object.keys(others)).toEqual([]);
  });
});
