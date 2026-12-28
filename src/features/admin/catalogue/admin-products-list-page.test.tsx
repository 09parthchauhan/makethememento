import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type {
  AdminCategory,
  ProductSummary,
} from "@/server/validators/catalog";

import { AdminProductsListContent } from "./admin-products-list-page";

const TS = "2026-06-15T14:30:00.000Z";
const category: AdminCategory = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "canvas-wall-art",
  name: "Canvas & Wall Art",
  description: "",
  sortOrder: 0,
  active: true,
  createdAt: TS,
  updatedAt: TS,
};

const buyProduct: ProductSummary = {
  id: "00000000-0000-4000-8000-000000000002",
  slug: "classic-canvas",
  name: "Classic Canvas",
  productType: "canvas",
  purchaseMode: "buy",
  category: { id: category.id, slug: category.slug, name: category.name },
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

const quoteProduct: ProductSummary = {
  ...buyProduct,
  id: "00000000-0000-4000-8000-000000000003",
  slug: "custom-statue",
  name: "Custom Statue",
  productType: "statue",
  purchaseMode: "quote",
  active: false,
  imageCount: 0,
  activeSizeCount: 0,
  fromPriceUsdCents: null,
  compareAtEnabled: false,
};

describe("AdminProductsListContent", () => {
  test("renders buy and quote products with status, mode, compare-at, and price", () => {
    const markup = renderToStaticMarkup(
      <AdminProductsListContent
        role="admin"
        categories={[category]}
        categoryFilter=""
        statusFilter="all"
        searchText=""
        state={{ kind: "loaded", products: [buyProduct, quoteProduct] }}
        onCategoryFilterChange={() => undefined}
        onStatusFilterChange={() => undefined}
        onSearchTextChange={() => undefined}
        onResetFilters={() => undefined}
        onRetry={() => undefined}
      />,
    );
    expect(markup).toContain('href="/admin/products/new"');
    expect(markup).toContain(`href="/admin/products/${buyProduct.id}"`);
    expect(markup).toContain("Classic Canvas");
    expect(markup).toContain("$49.00");
    expect(markup).toContain("Compare-at on");
    expect(markup).toContain("Custom Statue");
    expect(markup).toContain("Quote only");
    expect(markup).toContain(">Inactive<");
    expect(markup).not.toContain(">Archived<");
    expect(markup).toContain('<option value="archived">Inactive</option>');
  });

  test("hides New product action for staff and shows empty reset state", () => {
    const markup = renderToStaticMarkup(
      <AdminProductsListContent
        role="staff"
        categories={[category]}
        categoryFilter="canvas-wall-art"
        statusFilter="archived"
        searchText="missing"
        state={{ kind: "loaded", products: [] }}
        onCategoryFilterChange={() => undefined}
        onStatusFilterChange={() => undefined}
        onSearchTextChange={() => undefined}
        onResetFilters={() => undefined}
        onRetry={() => undefined}
      />,
    );
    expect(markup).not.toContain('href="/admin/products/new"');
    expect(markup).toContain("includes inactive records");
    expect(markup).toContain("No matching products");
    expect(markup).toContain("Reset filters");
  });

  test("shows a non-blocking warning while keeping products usable when category loading fails", () => {
    const markup = renderToStaticMarkup(
      <AdminProductsListContent
        role="admin"
        categories={[]}
        categoriesError="Network error. Check your connection and try again."
        categoryFilter=""
        statusFilter="all"
        searchText=""
        state={{ kind: "loaded", products: [buyProduct] }}
        onCategoryFilterChange={() => undefined}
        onStatusFilterChange={() => undefined}
        onSearchTextChange={() => undefined}
        onResetFilters={() => undefined}
        onRetry={() => undefined}
        onRetryCategories={() => undefined}
      />,
    );

    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Category filters could not be loaded");
    expect(markup).toContain("Retry categories");
    expect(markup).toContain("Classic Canvas");
    expect(markup).not.toContain("No categories exist");
  });
});
