import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { AdminCategory } from "@/server/validators/catalog";

import { AdminProductCreateContent } from "./admin-product-create-page";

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

describe("AdminProductCreateContent", () => {
  test("blocks staff from creating products", () => {
    const markup = renderToStaticMarkup(
      <AdminProductCreateContent
        role="staff"
        categoriesState={{ kind: "loaded", categories: [category] }}
        values={{
          categoryId: category.id,
          name: "",
          slug: "",
          description: "",
          productType: "",
          purchaseMode: "buy",
          sortOrder: "0",
        }}
        saving={false}
        errorMessage={null}
        onFieldChange={() => undefined}
        onRetryCategories={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Only admins can create products");
    expect(markup).not.toContain("Create product");
  });

  test("renders supported create fields and inactive-by-default notice for admin", () => {
    const markup = renderToStaticMarkup(
      <AdminProductCreateContent
        role="admin"
        categoriesState={{ kind: "loaded", categories: [category] }}
        values={{
          categoryId: category.id,
          name: "New Print",
          slug: "new-print",
          description: "Test description",
          productType: "canvas",
          purchaseMode: "buy",
          sortOrder: "0",
        }}
        saving={false}
        errorMessage="That slug is already in use by another product."
        onFieldChange={() => undefined}
        onRetryCategories={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(markup).toContain("Create product");
    expect(markup).toContain("inactive");
    expect(markup).not.toContain("created archived");
    expect(markup).toContain("compareAtEnabled");
    expect(markup).toContain("That slug is already in use");
    expect(markup).toContain('value="buy"');
    expect(markup).toContain('value="quote"');
  });
});
