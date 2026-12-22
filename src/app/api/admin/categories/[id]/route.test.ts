import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/server/auth/errors";
import { AdminCatalogError } from "@/server/services/admin-catalog-errors";

const guards = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireStaffOrAdmin: vi.fn(),
}));
vi.mock("@/server/auth/guards", () => guards);
vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://store.invalid" } }));

const service = vi.hoisted(() => ({ updateAdminCategory: vi.fn() }));
vi.mock("@/server/services/admin-catalog/categories", () => service);

const { PATCH, ...others } = await import("./route");

const id = "c47e9000-0000-4000-8000-000000000001";
const expectedUpdatedAt = "2026-01-02T03:04:05.678Z";
const admin = { role: "admin", adminUserId: "a", actor: { kind: "admin" } };
const category = {
  id,
  slug: "canvas-wall-art",
  name: "New name",
  description: "",
  sortOrder: 1,
  active: true,
  createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-01-02T03:04:06.000Z",
};

function patch(
  body: unknown,
  {
    origin = "https://store.invalid",
    headers = {},
  }: { origin?: string | null; headers?: Record<string, string> } = {},
) {
  return new Request(`http://localhost/api/admin/categories/${id}`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      ...(origin === null ? {} : { origin }),
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const context = (value = id) => ({ params: Promise.resolve({ id: value }) });

beforeEach(() => {
  guards.requireAdmin.mockResolvedValue(admin);
  service.updateAdminCategory.mockResolvedValue(category);
});

async function codeOf(response: Response) {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

describe("PATCH /api/admin/categories/[id]", () => {
  test("updates and returns 200 with the category", async () => {
    const response = await PATCH(
      patch({ name: "New name", expectedUpdatedAt }),
      context(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(category);
    expect(service.updateAdminCategory).toHaveBeenCalledWith(
      admin,
      id,
      { name: "New name" },
      expectedUpdatedAt,
    );
  });

  test("uses requireAdmin, not the staff guard", async () => {
    await PATCH(patch({ name: "x", expectedUpdatedAt }), context());
    expect(guards.requireAdmin).toHaveBeenCalledOnce();
    expect(guards.requireStaffOrAdmin).not.toHaveBeenCalled();
  });

  test("answers 401 without reading the body", async () => {
    guards.requireAdmin.mockRejectedValue(new UnauthenticatedError());
    const request = patch({ name: "x", expectedUpdatedAt });
    const response = await PATCH(request, context());
    expect(response.status).toBe(401);
    expect(request.bodyUsed).toBe(false);
    expect(service.updateAdminCategory).not.toHaveBeenCalled();
  });

  test("answers 403 to staff without reading the body or calling the service", async () => {
    guards.requireAdmin.mockRejectedValue(new ForbiddenError());
    const request = patch({ name: "x", expectedUpdatedAt });
    const response = await PATCH(request, context());
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe("forbidden");
    expect(request.bodyUsed).toBe(false);
    expect(service.updateAdminCategory).not.toHaveBeenCalled();
  });

  test.each([
    ["a different origin", "https://evil.invalid"],
    ["a missing Origin", null],
    ["the string null", "null"],
  ])("answers 403 for %s without reading the body", async (_label, origin) => {
    const request = patch({ name: "x", expectedUpdatedAt }, { origin });
    const response = await PATCH(request, context());
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe("forbidden");
    expect(request.bodyUsed).toBe(false);
    expect(service.updateAdminCategory).not.toHaveBeenCalled();
  });

  test("checks the origin before the path id", async () => {
    const response = await PATCH(
      patch(
        { name: "x", expectedUpdatedAt },
        { origin: "https://evil.invalid" },
      ),
      context("not-a-uuid"),
    );
    expect(response.status).toBe(403);
  });

  test("answers 404 for a malformed id before reading the body", async () => {
    const request = patch({ name: "x", expectedUpdatedAt });
    const response = await PATCH(request, context("not-a-uuid"));
    expect(response.status).toBe(404);
    expect(await codeOf(response)).toBe("not_found");
    expect(request.bodyUsed).toBe(false);
    expect(service.updateAdminCategory).not.toHaveBeenCalled();
  });

  test("answers 415 for a wrong Content-Type, before the size check", async () => {
    const response = await PATCH(
      patch("x".repeat(70_000), { headers: { "content-type": "text/plain" } }),
      context(),
    );
    expect(response.status).toBe(415);
  });

  test("answers 413 for a body over 64 KB", async () => {
    const response = await PATCH(
      patch(JSON.stringify({ name: "a".repeat(70_000), expectedUpdatedAt })),
      context(),
    );
    expect(response.status).toBe(413);
    expect(service.updateAdminCategory).not.toHaveBeenCalled();
  });

  test("answers 400 for invalid JSON", async () => {
    const response = await PATCH(patch("{nope"), context());
    expect(response.status).toBe(400);
  });

  test.each([
    ["a slug", { slug: "renamed", expectedUpdatedAt }],
    ["no expectedUpdatedAt", { name: "x" }],
    ["no field besides expectedUpdatedAt", { expectedUpdatedAt }],
    ["an unknown key", { name: "x", expectedUpdatedAt, id }],
    ["an invalid name", { name: "<b>", expectedUpdatedAt }],
  ])("answers 400 for %s", async (_label, body) => {
    const response = await PATCH(patch(body), context());
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe("invalid_input");
    expect(service.updateAdminCategory).not.toHaveBeenCalled();
  });

  test.each([["name_taken"], ["stale_write"], ["rule_violation"]] as const)(
    "maps the service error %s to 409",
    async (code) => {
      service.updateAdminCategory.mockRejectedValue(
        new AdminCatalogError(code),
      );
      const response = await PATCH(
        patch({ name: "x", expectedUpdatedAt }),
        context(),
      );
      expect(response.status).toBe(409);
      expect(await codeOf(response)).toBe(code);
    },
  );

  test("maps a missing category to 404", async () => {
    service.updateAdminCategory.mockRejectedValue(
      new AdminCatalogError("not_found"),
    );
    const response = await PATCH(
      patch({ name: "x", expectedUpdatedAt }),
      context(),
    );
    expect(response.status).toBe(404);
  });

  test("answers a safe 500 for an unexpected failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    service.updateAdminCategory.mockRejectedValue(new Error("a@b.test"));
    const response = await PATCH(
      patch({ name: "x", expectedUpdatedAt }),
      context(),
    );
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("a@b.test");
  });

  test("exports only PATCH: no POST, GET or DELETE", () => {
    expect(Object.keys(others)).toEqual([]);
  });

  test("calls the same-origin check and the admin guard in the route source", () => {
    const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
    expect(source).toMatch(/requireAdmin/);
    expect(source).toMatch(/isSameOrigin/);
  });
});
