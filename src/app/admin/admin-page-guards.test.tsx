import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type { AdminAccess } from "@/features/admin/admin-access";

const mockResolveAdminAccess = vi.fn<() => Promise<AdminAccess>>();
const mockListCategories = vi.fn();
const mockListProducts = vi.fn();

vi.mock("@/features/admin/admin-access", () => ({
  resolveAdminAccess: () => mockResolveAdminAccess(),
}));

vi.mock("@/features/admin/catalogue/admin-api-client", () => ({
  listAdminCategories: (...args: unknown[]) => mockListCategories(...args),
  listAdminProducts: (...args: unknown[]) => mockListProducts(...args),
  updateAdminCategory: vi.fn(),
  createAdminProduct: vi.fn(),
  getAdminProduct: vi.fn(),
  updateAdminProduct: vi.fn(),
}));

const mockRedirect = vi.fn((target: string) => {
  throw new Error(`NEXT_REDIRECT:${target}`);
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  redirect: (target: string) => mockRedirect(target),
}));

import AdminCategoriesRoute from "./categories/page";
import AdminLayout from "./layout";
import AdminHomeRoute from "./page";
import AdminProductDetailRoute from "./products/[id]/page";
import AdminProductCreateRoute from "./products/new/page";
import AdminProductsRoute from "./products/page";

const deniedCases = [
  {
    kind: "unauthenticated" as const,
    expectedText: "Sign in to access the catalogue admin",
  },
  {
    kind: "forbidden" as const,
    expectedText: "You do not have access to admin catalogue tools",
  },
  {
    kind: "error" as const,
    expectedText: "Admin access could not be verified",
  },
];

describe("Admin layout and page access guards", () => {
  beforeEach(() => {
    mockResolveAdminAccess.mockReset();
    mockListCategories.mockReset();
    mockListProducts.mockReset();
  });

  test.each(deniedCases)(
    "AdminLayout blocks children on $kind without fetching catalogue data",
    async ({ kind, expectedText }) => {
      mockResolveAdminAccess.mockResolvedValue({ kind });
      const element = await AdminLayout({
        children: <div>PROTECTED_ADMIN_CHILD</div>,
      });
      const markup = renderToStaticMarkup(element);

      expect(mockResolveAdminAccess).toHaveBeenCalledTimes(1);
      expect(markup).toContain(expectedText);
      expect(markup).not.toContain("PROTECTED_ADMIN_CHILD");
      expect(mockListCategories).not.toHaveBeenCalled();
      expect(mockListProducts).not.toHaveBeenCalled();
    },
  );

  test.each([
    { name: "AdminHomeRoute", render: () => AdminHomeRoute() },
    { name: "AdminCategoriesRoute", render: () => AdminCategoriesRoute() },
    { name: "AdminProductsRoute", render: () => AdminProductsRoute() },
    {
      name: "AdminProductCreateRoute",
      render: () => AdminProductCreateRoute(),
    },
    {
      name: "AdminProductDetailRoute",
      render: () =>
        AdminProductDetailRoute({
          params: Promise.resolve({
            id: "00000000-0000-4000-8000-000000000002",
          }),
        }),
    },
  ])("$name enforces access guard for all denied paths", async ({ render }) => {
    for (const { kind, expectedText } of deniedCases) {
      mockResolveAdminAccess.mockReset();
      mockListCategories.mockReset();
      mockListProducts.mockReset();
      mockResolveAdminAccess.mockResolvedValue({ kind });

      const element = await render();
      const markup = renderToStaticMarkup(element);

      expect(mockResolveAdminAccess).toHaveBeenCalledTimes(1);
      expect(markup).toContain(expectedText);
      expect(markup).not.toContain("Loading catalogue summary");
      expect(markup).not.toContain("Loading categories");
      expect(markup).not.toContain("Loading products");
      expect(mockListCategories).not.toHaveBeenCalled();
      expect(mockListProducts).not.toHaveBeenCalled();
    }
  });

  test("AdminLayout renders children when authorized", async () => {
    mockResolveAdminAccess.mockResolvedValue({
      kind: "authorized",
      role: "admin",
      twoFactorVerified: true,
      mfaEnrolled: true,
    });
    const element = await AdminLayout({
      children: <div>PROTECTED_ADMIN_CHILD</div>,
    });
    const markup = renderToStaticMarkup(element);
    expect(markup).toContain("PROTECTED_ADMIN_CHILD");
  });

  // The layout still renders children for an mfa_required session. That is a
  // known gap, not the intended behaviour: protection currently depends on
  // each page redirecting itself (asserted below). See the KNOWN GAP test in
  // admin-page-mfa-enforcement.test.tsx.
  test("AdminLayout hides admin navigation when MFA verification is required (children still render: known gap)", async () => {
    mockResolveAdminAccess.mockResolvedValue({
      kind: "mfa_required",
      role: "admin",
      enrolled: true,
    });
    const element = await AdminLayout({
      children: <div>MFA_ROUTE_CONTENT</div>,
    });
    const markup = renderToStaticMarkup(element);
    expect(markup).toContain("MFA_ROUTE_CONTENT");
    expect(markup).not.toContain('aria-label="Admin navigation"');
  });

  test.each([
    { name: "AdminHomeRoute", render: () => AdminHomeRoute() },
    { name: "AdminCategoriesRoute", render: () => AdminCategoriesRoute() },
    { name: "AdminProductsRoute", render: () => AdminProductsRoute() },
    {
      name: "AdminProductCreateRoute",
      render: () => AdminProductCreateRoute(),
    },
    {
      name: "AdminProductDetailRoute",
      render: () =>
        AdminProductDetailRoute({
          params: Promise.resolve({
            id: "00000000-0000-4000-8000-000000000002",
          }),
        }),
    },
  ])(
    "$name redirects unverified MFA sessions to /admin/mfa",
    async ({ render }) => {
      mockResolveAdminAccess.mockReset();
      mockRedirect.mockClear();
      mockResolveAdminAccess.mockResolvedValue({
        kind: "mfa_required",
        role: "admin",
        enrolled: true,
      });
      await expect(render()).rejects.toThrow("NEXT_REDIRECT:/admin/mfa");
      expect(mockRedirect).toHaveBeenCalledWith("/admin/mfa");
    },
  );
});
