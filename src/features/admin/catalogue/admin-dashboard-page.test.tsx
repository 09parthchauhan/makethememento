import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { AdminDashboardContent } from "./admin-dashboard-page";
import type {
  AdminCategory,
  ProductSummary,
} from "@/server/validators/catalog";

const TS = "2026-06-15T14:30:00.000Z";
const sampleCategory: AdminCategory = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "canvas-wall-art",
  name: "Canvas & Wall Art",
  description: "Canvas prints",
  sortOrder: 0,
  active: true,
  createdAt: TS,
  updatedAt: TS,
};

const sampleProduct: ProductSummary = {
  id: "00000000-0000-4000-8000-000000000002",
  slug: "classic-canvas",
  name: "Classic Canvas",
  productType: "canvas",
  purchaseMode: "buy",
  category: {
    id: sampleCategory.id,
    slug: sampleCategory.slug,
    name: sampleCategory.name,
  },
  sortOrder: 0,
  active: true,
  imageCount: 2,
  activeSizeCount: 3,
  fromPriceUsdCents: 4900,
  currency: "USD",
  compareAtEnabled: true,
  createdAt: TS,
  updatedAt: TS,
};

describe("AdminDashboardContent", () => {
  test("renders loading and error states", () => {
    expect(
      renderToStaticMarkup(
        <AdminDashboardContent
          role="admin"
          state={{ kind: "loading" }}
          onRetry={() => undefined}
        />,
      ),
    ).toContain('aria-busy="true"');

    const errorMarkup = renderToStaticMarkup(
      <AdminDashboardContent
        role="admin"
        state={{ kind: "error", message: "Something went wrong." }}
        onRetry={() => undefined}
      />,
    );
    expect(errorMarkup).toContain('role="alert"');
    expect(errorMarkup).toContain("Try again");
  });

  test("renders live summary counts and admin-only New product link", () => {
    const adminMarkup = renderToStaticMarkup(
      <AdminDashboardContent
        role="admin"
        state={{
          kind: "loaded",
          categories: [
            sampleCategory,
            {
              ...sampleCategory,
              id: "00000000-0000-4000-8000-000000000003",
              active: false,
            },
          ],
          products: [
            sampleProduct,
            {
              ...sampleProduct,
              id: "00000000-0000-4000-8000-000000000004",
              purchaseMode: "quote",
              active: false,
            },
          ],
        }}
        onRetry={() => undefined}
      />,
    );
    expect(adminMarkup).toContain("Catalogue overview");
    expect(adminMarkup).toContain('href="/admin/categories"');
    expect(adminMarkup).toContain('href="/admin/products"');
    expect(adminMarkup).toContain('href="/admin/products/new"');
    expect(adminMarkup).toContain("gallery images");
    expect(adminMarkup).toContain("1 active · 1 inactive");
    expect(adminMarkup).not.toContain("1 archived");

    const staffMarkup = renderToStaticMarkup(
      <AdminDashboardContent
        role="staff"
        state={{
          kind: "loaded",
          categories: [sampleCategory],
          products: [sampleProduct],
        }}
        onRetry={() => undefined}
      />,
    );
    expect(staffMarkup).not.toContain('href="/admin/products/new"');
  });
});
