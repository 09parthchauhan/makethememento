import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type {
  AdminCategory,
  AdminProductDetail,
} from "@/server/validators/catalog";

import {
  AdminProductDetailContent,
  applyProductReload,
  buildProductPatchChanges,
  canMutateProduct,
  mergeGalleryProductUpdate,
  productToDraft,
  requiresSlugChangeConfirmation,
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
    expect(markup).toContain("Upload image");
    expect(markup).toContain("Add size");
    expect(markup).toContain("Add template");
    expect(markup).toContain("12 x 16 in");
    expect(markup).toContain("$49.00");
    expect(markup).toContain("$69.00");
    expect(markup).toContain("Gallery wrap");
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
    expect(markup).not.toContain("Upload image");
    expect(markup).not.toContain("Add size");
    expect(markup).not.toContain("Add template");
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

  test("disables Save changes and Reload latest while gallery mutation is in progress", () => {
    const markup = renderToStaticMarkup(
      <AdminProductDetailContent
        role="admin"
        state={{ kind: "loaded", product, categories: [category] }}
        formValues={{
          categoryId: product.category.id,
          name: "Unsaved Edited Name",
          slug: product.slug,
          description: product.description,
          productType: product.productType,
          purchaseMode: product.purchaseMode,
          sortOrder: "0",
          active: false,
          compareAtEnabled: false,
        }}
        saving={false}
        galleryBusy
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onRetry={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(markup).toContain("Unsaved Edited Name");
    expect(markup).toContain("Gallery update in progress");
    expect(markup).toMatch(
      /<button[^>]*disabled=""[^>]*>Gallery update in progress/,
    );
  });

  test("gallery upload, reorder, and removal sync updatedAt and images without overwriting unsaved form changes", () => {
    const dirtyForm = {
      categoryId: product.category.id,
      name: "Edited Product Name",
      slug: product.slug,
      description: "Edited description\r\nLine 2",
      productType: product.productType,
      purchaseMode: product.purchaseMode,
      sortOrder: "5",
      active: false,
      compareAtEnabled: false,
    };

    const uploadedKey =
      "products/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000099.webp";
    const afterUpload = mergeGalleryProductUpdate(product, {
      ...product,
      imageKeys: [uploadedKey],
      images: [{ key: uploadedKey, url: "https://storage.invalid/new.webp" }],
      updatedAt: "2026-06-15T15:00:00.000Z",
    });

    expect(afterUpload.updatedAt).toBe("2026-06-15T15:00:00.000Z");
    expect(afterUpload.imageKeys).toEqual([uploadedKey]);
    expect(afterUpload.name).toBe("Classic Canvas");

    // Subsequent save uses the refreshed updatedAt and preserves dirty edits without imageKeys.
    const patchAfterUpload = buildProductPatchChanges(
      afterUpload,
      dirtyForm,
      5,
    );
    expect(patchAfterUpload).toEqual({
      expectedUpdatedAt: "2026-06-15T15:00:00.000Z",
      name: "Edited Product Name",
      description: "Edited description\nLine 2",
      sortOrder: 5,
    });
    expect(patchAfterUpload).not.toHaveProperty("imageKeys");

    // Simulate reorder/remove bumping updatedAt again.
    const afterRemove = mergeGalleryProductUpdate(afterUpload, {
      ...afterUpload,
      imageKeys: [],
      images: [],
      updatedAt: "2026-06-15T15:05:00.000Z",
    });
    const patchAfterRemove = buildProductPatchChanges(
      afterRemove,
      dirtyForm,
      5,
    );
    expect(patchAfterRemove.expectedUpdatedAt).toBe("2026-06-15T15:05:00.000Z");
    expect(patchAfterRemove.name).toBe("Edited Product Name");
    expect(patchAfterRemove).not.toHaveProperty("imageKeys");
  });

  test("stale-write reload preserves dirty fields, refreshes untouched fields, and PATCH omits untouched remote changes", () => {
    const initialDraft = productToDraft(product);
    const dirtyDraft = {
      ...initialDraft,
      values: { ...initialDraft.values, name: "Locally Renamed Canvas" },
    };

    const serverLatest: AdminProductDetail = {
      ...product,
      description: "Newer remote description",
      sortOrder: 9,
      updatedAt: "2026-06-15T16:30:00.000Z",
    };

    const reloaded = applyProductReload(dirtyDraft, serverLatest);
    expect(reloaded.values.name).toBe("Locally Renamed Canvas");
    expect(reloaded.values.description).toBe("Newer remote description");
    expect(reloaded.values.sortOrder).toBe("9");
    expect(reloaded.baseUpdatedAt).toBe("2026-06-15T16:30:00.000Z");

    const patch = buildProductPatchChanges(
      reloaded.baseSnapshot,
      reloaded.values,
      9,
      reloaded.baseUpdatedAt,
    );
    expect(patch).toEqual({
      expectedUpdatedAt: "2026-06-15T16:30:00.000Z",
      name: "Locally Renamed Canvas",
    });
    expect(patch).not.toHaveProperty("description");
    expect(patch).not.toHaveProperty("sortOrder");
  });

  test("unknown category does not count as active and disables Activate checkbox with explanation", () => {
    const productWithImage: AdminProductDetail = {
      ...product,
      imageKeys: ["products/demo/a.webp"],
      images: [
        {
          key: "products/demo/a.webp",
          url: "https://storage.invalid/a.webp",
        },
      ],
    };

    const markup = renderToStaticMarkup(
      <AdminProductDetailContent
        role="admin"
        state={{
          kind: "loaded",
          product: productWithImage,
          categories: [],
        }}
        formValues={{
          categoryId: "00000000-0000-4000-8000-999999999999",
          name: productWithImage.name,
          slug: productWithImage.slug,
          description: productWithImage.description,
          productType: productWithImage.productType,
          purchaseMode: productWithImage.purchaseMode,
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

    expect(markup).toMatch(/<input[^>]*type="checkbox"[^>]*disabled=""/);
    expect(markup).toContain("Assigned to an active category");
    expect(markup).toContain("(missing)");
    expect(markup).toContain("Activation disabled until");
  });

  test("requires confirmation only when changing slug of an active product", () => {
    expect(
      requiresSlugChangeConfirmation(
        { ...product, active: true },
        "new-classic-canvas",
      ),
    ).toBe(true);
    expect(
      requiresSlugChangeConfirmation(
        { ...product, active: true },
        product.slug,
      ),
    ).toBe(false);
    expect(
      requiresSlugChangeConfirmation(
        { ...product, active: false },
        "new-classic-canvas",
      ),
    ).toBe(false);

    const activeProduct = { ...product, active: true };
    const markup = renderToStaticMarkup(
      <AdminProductDetailContent
        role="admin"
        state={{
          kind: "loaded",
          product: activeProduct,
          categories: [category],
        }}
        formValues={{
          categoryId: category.id,
          name: activeProduct.name,
          slug: "renamed-public-slug",
          description: activeProduct.description,
          productType: activeProduct.productType,
          purchaseMode: activeProduct.purchaseMode,
          sortOrder: "0",
          active: true,
          compareAtEnabled: false,
        }}
        confirmSlugChange
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onRetry={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onConfirmSlugChange={() => undefined}
        onCancelSlugChange={() => undefined}
      />,
    );

    expect(markup).toContain("public URL");
    expect(markup).toContain("Confirm slug change");
    expect(markup).toContain("Cancel slug change");
  });

  test("restricts product mutation actions to admin role only", () => {
    expect(canMutateProduct("admin")).toBe(true);
    expect(canMutateProduct("staff")).toBe(false);
  });
});
