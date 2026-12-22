import { beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/server/auth/errors";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));
const guards = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireStaffOrAdmin: vi.fn(),
}));
vi.mock("@/server/auth/guards", () => guards);
const limit = vi.hoisted(() => ({ checkAdminUploadLimit: vi.fn() }));
vi.mock("@/server/services/product-images/limit", () => limit);
const service = vi.hoisted(() => ({ uploadProductImage: vi.fn() }));
vi.mock("@/server/services/product-images/upload", () => service);

const { POST, ...others } = await import("./route");

const stamp = "2026-01-02T03:04:05.678Z";
const productId = "11111111-1111-4111-8111-111111111111";
const categoryId = "22222222-2222-4222-8222-222222222222";
const galleryKey = `products/${productId}/44444444-4444-4444-8444-444444444444.webp`;
const templateKey = `templates/${productId}/55555555-5555-4555-8555-555555555555.png`;
const detail = {
  id: productId,
  slug: "classic-canvas",
  name: "Classic Canvas",
  description: "",
  productType: "canvas",
  purchaseMode: "buy",
  category: { id: categoryId, slug: "canvas-wall-art", name: "Canvas" },
  sortOrder: 0,
  active: false,
  compareAtEnabled: false,
  imageKeys: [galleryKey],
  images: [{ key: galleryKey, url: `https://storage.invalid/${galleryKey}` }],
  sizes: [],
  templates: [],
  createdAt: stamp,
  updatedAt: stamp,
};
const admin = {
  role: "admin",
  adminUserId: "33333333-3333-4333-8333-333333333333",
  actor: { kind: "admin" },
};
const url = `https://store.invalid/api/admin/products/${productId}/images`;
const context = (id = productId) => ({ params: Promise.resolve({ id }) });

function upload(
  purpose: string | null = "gallery",
  init: { origin?: string | null; filename?: string } = {},
) {
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
    init.filename ?? "photo.png",
  );
  if (purpose !== null) form.append("purpose", purpose);
  const request = new Request(url, { method: "POST", body: form });
  if (init.origin !== null)
    request.headers.set("origin", init.origin ?? "https://store.invalid");
  return request;
}

beforeEach(() => {
  vi.clearAllMocks();
  guards.requireAdmin.mockResolvedValue(admin);
  limit.checkAdminUploadLimit.mockResolvedValue("allowed");
  service.uploadProductImage.mockResolvedValue({
    purpose: "gallery",
    product: detail,
  });
});

describe("POST /api/admin/products/[id]/images", () => {
  test("gallery upload: 201 with AdminProductDetail", async () => {
    const response = await POST(upload("gallery"), context());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(detail);
    expect(limit.checkAdminUploadLimit).toHaveBeenCalledWith(admin.adminUserId);
    expect(service.uploadProductImage).toHaveBeenCalledWith(admin, productId, {
      purpose: "gallery",
      bytes: new Uint8Array([1, 2, 3]),
    });
  });

  test("template upload: 201 with key, url and the stored size", async () => {
    service.uploadProductImage.mockResolvedValueOnce({
      purpose: "template",
      key: templateKey,
      url: `https://storage.invalid/${templateKey}`,
      width: 2400,
      height: 1600,
      downscaled: true,
    });
    const response = await POST(upload("template"), context());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      key: templateKey,
      url: `https://storage.invalid/${templateKey}`,
      width: 2400,
      height: 1600,
      downscaled: true,
    });
  });

  test("401 and 403 (staff) come first; the body is never read", async () => {
    guards.requireAdmin.mockRejectedValueOnce(new UnauthenticatedError());
    const anonymous = upload();
    expect((await POST(anonymous, context())).status).toBe(401);
    expect(anonymous.bodyUsed).toBe(false);
    guards.requireAdmin.mockRejectedValueOnce(new ForbiddenError());
    const staff = upload();
    expect((await POST(staff, context())).status).toBe(403);
    expect(staff.bodyUsed).toBe(false);
    expect(limit.checkAdminUploadLimit).not.toHaveBeenCalled();
    expect(service.uploadProductImage).not.toHaveBeenCalled();
  });

  test("cross-origin or missing Origin is 403 before the body is read", async () => {
    const cross = upload("gallery", { origin: "https://evil.invalid" });
    expect((await POST(cross, context())).status).toBe(403);
    expect(cross.bodyUsed).toBe(false);
    const missing = upload("gallery", { origin: null });
    expect((await POST(missing, context())).status).toBe(403);
    expect(service.uploadProductImage).not.toHaveBeenCalled();
  });

  test("a malformed product id is 404 before the body is read", async () => {
    const request = upload();
    expect((await POST(request, context("nope"))).status).toBe(404);
    expect(request.bodyUsed).toBe(false);
  });

  test("rate limited is 429 and an unavailable limiter is 503 (fails closed)", async () => {
    limit.checkAdminUploadLimit.mockResolvedValueOnce("limited");
    const limited = upload();
    const response = await POST(limited, context());
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      error: { code: "rate_limited" },
    });
    expect(limited.bodyUsed).toBe(false);
    limit.checkAdminUploadLimit.mockResolvedValueOnce("unavailable");
    expect((await POST(upload(), context())).status).toBe(503);
    expect(service.uploadProductImage).not.toHaveBeenCalled();
  });

  test("415 for a non-multipart body, before 413", async () => {
    const request = new Request(url, {
      method: "POST",
      headers: {
        origin: "https://store.invalid",
        "content-type": "application/json",
        "content-length": "999999999",
      },
      body: "{}",
    });
    expect((await POST(request, context())).status).toBe(415);
  });

  test("413 for a declared body over the cap", async () => {
    const request = new Request(url, {
      method: "POST",
      headers: {
        origin: "https://store.invalid",
        "content-type": "multipart/form-data; boundary=x",
        "content-length": "999999999",
      },
      body: "x",
    });
    expect((await POST(request, context())).status).toBe(413);
  });

  test("400 for a missing purpose; the service is not called", async () => {
    expect((await POST(upload(null), context())).status).toBe(400);
    expect(service.uploadProductImage).not.toHaveBeenCalled();
  });

  test.each([
    ["unsupported_media_type", 415],
    ["invalid_input", 400],
    ["rule_violation", 409],
    ["not_found", 404],
  ] as const)("maps %s to %i", async (code, status) => {
    service.uploadProductImage.mockRejectedValueOnce(
      new AdminCatalogError(code),
    );
    const response = await POST(upload(), context());
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  });

  test("an unexpected failure is 500 and never echoes the filename", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    service.uploadProductImage.mockRejectedValueOnce(
      new Error("boom secret-file-name.png"),
    );
    const response = await POST(
      upload("gallery", { filename: "secret-file-name.png" }),
      context(),
    );
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("secret-file-name");
    expect(text).not.toContain("boom");
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-file-name");
  });

  test("an uppercase product id is canonicalised: 201 with a lowercase key", async () => {
    const { productImageKey } = await import("@/server/storage/buckets");
    service.uploadProductImage.mockImplementationOnce(
      async (_auth: unknown, id: string) => {
        const key = productImageKey(id, "template");
        return {
          purpose: "template",
          key,
          url: `https://storage.invalid/${key}`,
          width: 800,
          height: 600,
          downscaled: false,
        };
      },
    );
    const lettered = "aabbccdd-1111-4111-8111-1111111111ef";
    const response = await POST(
      upload("template"),
      context(lettered.toUpperCase()),
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as { key: string };
    expect(body.key).toMatch(new RegExp(`^templates/${lettered}/`));
    expect(service.uploadProductImage).toHaveBeenCalledWith(
      admin,
      lettered,
      expect.anything(),
    );
  });

  test("an unknown uppercase product id is 404", async () => {
    service.uploadProductImage.mockRejectedValueOnce(
      new AdminCatalogError("not_found"),
    );
    const response = await POST(
      upload(),
      context("99999999-9999-4999-8999-99999999ABCD"),
    );
    expect(response.status).toBe(404);
    expect(service.uploadProductImage).toHaveBeenCalledWith(
      admin,
      "99999999-9999-4999-8999-99999999abcd",
      expect.anything(),
    );
  });

  test("exports only POST", () => {
    expect(Object.keys(others)).toEqual([]);
  });
});
