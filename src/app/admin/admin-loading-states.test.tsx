import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import AdminCategoriesLoading from "./(verified)/categories/loading";
import AdminLoading from "./loading";
import AdminProductsLoading from "./(verified)/products/loading";
import { AdminCategoriesContent } from "@/features/admin/catalogue/admin-categories-page";
import { AdminDashboardContent } from "@/features/admin/catalogue/admin-dashboard-page";
import { AdminProductsListContent } from "@/features/admin/catalogue/admin-products-list-page";

describe("Admin loading and error/retry states", () => {
  test.each([
    { name: "/admin/loading.tsx", render: () => <AdminLoading /> },
    {
      name: "/admin/categories/loading.tsx",
      render: () => <AdminCategoriesLoading />,
    },
    {
      name: "/admin/products/loading.tsx",
      render: () => <AdminProductsLoading />,
    },
  ])("$name renders accessible skeleton without fake data", ({ render }) => {
    const markup = renderToStaticMarkup(render());
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('role="status"');
    expect(markup).not.toContain("Canvas &amp; Wall Art");
    expect(markup).not.toContain("Classic Canvas");
    expect(markup).not.toContain("$");
  });

  test("dashboard, categories, and products show visible error + retry button without fake data", () => {
    const dashErr = renderToStaticMarkup(
      <AdminDashboardContent
        role="admin"
        state={{ kind: "error", message: "Network error." }}
        onRetry={() => undefined}
      />,
    );
    expect(dashErr).toContain('role="alert"');
    expect(dashErr).toContain("Try again");
    expect(dashErr).not.toContain("Catalogue counts");

    const catErr = renderToStaticMarkup(
      <AdminCategoriesContent
        role="admin"
        state={{ kind: "error", message: "Network error." }}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onRetry={() => undefined}
        onStartEdit={() => undefined}
        onCancelEdit={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
      />,
    );
    expect(catErr).toContain('role="alert"');
    expect(catErr).toContain("Try again");
    expect(catErr).not.toContain("canvas-wall-art");

    const prodErr = renderToStaticMarkup(
      <AdminProductsListContent
        role="admin"
        categories={[]}
        categoryFilter=""
        statusFilter="all"
        searchText=""
        state={{ kind: "error", message: "Network error." }}
        onCategoryFilterChange={() => undefined}
        onStatusFilterChange={() => undefined}
        onSearchTextChange={() => undefined}
        onResetFilters={() => undefined}
        onRetry={() => undefined}
      />,
    );
    expect(prodErr).toContain('role="alert"');
    expect(prodErr).toContain("Try again");
    expect(prodErr).not.toContain("Showing ");
  });
});
