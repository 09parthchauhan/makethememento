import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type {
  AdminCategory,
  AdminProductDetail,
} from "@/server/validators/catalog";

import {
  AdminProductDetailContent,
  buildProductPatchChanges,
} from "./admin-product-detail-page";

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

const product: AdminProductDetail = {
  id: "00000000-0000-4000-8000-000000000002",
  slug: "classic-canvas",
  name: "Classic Canvas",
  description: "Printed on cotton canvas",
  productType: "canvas",
  purchaseMode: "buy",
  category: { id: category.id, slug: category.slug, name: category.name },
  sortOrder: 0,
  active: false,
  compareAtEnabled: false,
  imageKeys: [],
  images: [],
  sizes: [
    {
      id: "00000000-0000-4000-8000-000000000003",
      label: "12 x 16 in",
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 4900,
      compareAtPriceUsdCents: 6900,
      currency: "USD",
      attributes: { finish: "Matte" },
      sortOrder: 0,
      active: true,
      createdAt: TS,
      updatedAt: TS,
    },
  ],
  templates: [
    {
      id: "00000000-0000-4000-8000-000000000004",
      sizeId: null,
      variantLabel: "Gallery wrap",
      templateImageKey:
        "templates/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000005.png",
      templateImageUrl:
        "https://storage.invalid/storage/v1/object/public/product-images/templates/demo.png",
      printArea: { x: 0, y: 0, width: 1200, height: 1600 },
      bleedPx: 30,
      edgeMode: "wrap",
      thicknessMm: 38,
      material: "canvas",
      sortOrder: 0,
      active: true,
      createdAt: TS,
      updatedAt: TS,
    },
  ],
  createdAt: TS,
  updatedAt: TS,
};

describe("AdminProductDetailContent", () => {
  test("renders admin editor with activation checklist, stale-write reload, and interactive Phase C editors", () => {
    const markup = renderToStaticMarkup(
      <AdminProductDetailContent
        role="admin"
        state={{ kind: "loaded", product, categories: [category] }}
        formValues={{
          categoryId: product.category.id,
          name: product.name,
          slug: product.slug,
          description: product.description,
          productType: product.productType,
          purchaseMode: product.purchaseMode,
          sortOrder: "0",
          active: false,
          compareAtEnabled: false,
        }}
        saving={false}
        errorMessage="This record was updated elsewhere."
        staleWrite
        successMessage={null}
        onRetry={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(markup).toContain("Save changes");
    expect(markup).toContain("Reload latest");
    expect(markup).toContain(">Inactive<");
    expect(markup).not.toContain(">Archived<");
    expect(markup).toContain("Activation checklist");
    expect(markup).toContain("At least one gallery image uploaded");
    expect(markup).toContain("Add size");
    expect(markup).toContain("12 x 16 in");
    expect(markup).toContain("$49.00");
    expect(markup).toContain("$69.00");
  });

  test("renders read-only view for staff with no save or Phase C mutation controls", () => {
    const markup = renderToStaticMarkup(
      <AdminProductDetailContent
        role="staff"
        state={{ kind: "loaded", product, categories: [category] }}
        formValues={{
          categoryId: product.category.id,
          name: product.name,
          slug: product.slug,
          description: product.description,
          productType: product.productType,
          purchaseMode: product.purchaseMode,
          sortOrder: "0",
          active: false,
          compareAtEnabled: false,
        }}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onRetry={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(markup).toContain("Read-only staff view");
    expect(markup).not.toContain("Save changes");
    expect(markup).not.toContain("Add size");
  });

  test("renders not-found state cleanly", () => {
    const markup = renderToStaticMarkup(
      <AdminProductDetailContent
        role="admin"
        state={{ kind: "not_found" }}
        formValues={null}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onRetry={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(markup).toContain("Product not found");
    expect(markup).toContain('href="/admin/products"');
  });

  test("builds minimal product patch payload with expectedUpdatedAt and normalized description", () => {
    const patch = buildProductPatchChanges(
      product,
      {
        categoryId: product.category.id,
        name: "Edited Product Name",
        slug: product.slug,
        description: "Edited description\r\nLine 2",
        productType: product.productType,
        purchaseMode: product.purchaseMode,
        sortOrder: "5",
        active: false,
        compareAtEnabled: false,
      },
      5,
    );

    expect(patch).toEqual({
      expectedUpdatedAt: TS,
      name: "Edited Product Name",
      description: "Edited description\nLine 2",
      sortOrder: 5,
    });
    expect(patch).not.toHaveProperty("imageKeys");
  });
});
