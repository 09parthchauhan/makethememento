import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import type { AdminCategory } from "@/server/validators/catalog";

import { createAdminProduct, updateAdminProduct } from "./admin-api-client";
import {
  AdminProductCreateContent,
  AdminProductCreatePage,
} from "./admin-product-create-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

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
    const pageMarkup = renderToStaticMarkup(
      <AdminProductCreatePage role="staff" />,
    );
    expect(pageMarkup).toContain('role="alert"');
    expect(pageMarkup).toContain("Only admins can create products");
    expect(pageMarkup).not.toContain("Create product");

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

  test("maps real HTTP 409 slug_taken API responses from create and update endpoints safely", async () => {
    const conflictResponse = () =>
      new Response(
        JSON.stringify({
          error: { code: "slug_taken", message: "db-constraint-detail" },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      );

    const createFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(conflictResponse());
    const createRes = await createAdminProduct(
      {
        categoryId: category.id,
        slug: "duplicate-slug",
        name: "Duplicate",
        description: "",
        productType: "canvas",
        purchaseMode: "buy",
        sortOrder: 0,
      },
      { fetchImpl: createFetch },
    );
    expect(createRes.ok).toBe(false);
    if (!createRes.ok && !createRes.aborted) {
      expect(createRes.error.status).toBe(409);
      expect(createRes.error.code).toBe("slug_taken");
      expect(createRes.error.message).toBe(
        "That slug is already in use by another product.",
      );
      expect(createRes.error.message).not.toContain("db-constraint-detail");
    } else {
      throw new Error("Expected slug_taken error result.");
    }

    const patchFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(conflictResponse());
    const patchRes = await updateAdminProduct(
      "00000000-0000-4000-8000-000000000002",
      { slug: "duplicate-slug", expectedUpdatedAt: TS },
      { fetchImpl: patchFetch },
    );
    expect(patchRes.ok).toBe(false);
    if (!patchRes.ok && !patchRes.aborted) {
      expect(patchRes.error.status).toBe(409);
      expect(patchRes.error.code).toBe("slug_taken");
      expect(patchRes.error.message).not.toContain("db-constraint-detail");
    } else {
      throw new Error("Expected slug_taken error result.");
    }
  });
});
