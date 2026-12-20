import { beforeEach, describe, expect, test, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/server/auth/errors";

const guards = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  requireStaffOrAdmin: vi.fn(),
}));
vi.mock("@/server/auth/guards", () => guards);

const service = vi.hoisted(() => ({ listAdminCategories: vi.fn() }));
vi.mock("@/server/services/admin-catalog/categories", () => service);

const { GET, ...others } = await import("./route");

const category = {
  id: "c47e9000-0000-4000-8000-000000000001",
  slug: "canvas-wall-art",
  name: "Canvas & Wall Art",
  description: "",
  sortOrder: 1,
  active: false,
  createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-01-02T03:04:05.678Z",
};
const staff = { role: "staff", adminUserId: "s", actor: { kind: "staff" } };

beforeEach(() => {
  guards.requireStaffOrAdmin.mockResolvedValue(staff);
  service.listAdminCategories.mockResolvedValue([category]);
});

const request = () => new Request("http://localhost/api/admin/categories");

describe("GET /api/admin/categories", () => {
  test("staff can read the list, archived categories included", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ categories: [category] });
    expect(guards.requireStaffOrAdmin).toHaveBeenCalledOnce();
    expect(guards.requireAdmin).not.toHaveBeenCalled();
    expect(service.listAdminCategories).toHaveBeenCalledWith(staff);
  });

  test("answers 401 without a session and never calls the service", async () => {
    guards.requireStaffOrAdmin.mockRejectedValue(new UnauthenticatedError());
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "unauthenticated" },
    });
    expect(service.listAdminCategories).not.toHaveBeenCalled();
  });

  test("answers 403 for a customer and never calls the service", async () => {
    guards.requireStaffOrAdmin.mockRejectedValue(new ForbiddenError());
    const response = await GET(request());
    expect(response.status).toBe(403);
    expect(service.listAdminCategories).not.toHaveBeenCalled();
  });

  test("answers a safe 500 when the service fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    service.listAdminCategories.mockRejectedValue(new Error("a@b.test"));
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("a@b.test");
  });

  test("exports only GET: no POST, PATCH or DELETE", () => {
    expect(Object.keys(others)).toEqual([]);
  });
});
