import type * as ReactModule from "react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type {
  AdminCategory,
  AdminProductDetail,
  AdminSize,
  AdminTemplate,
  AdminTemplateImageUpload,
} from "@/server/validators/catalog";

import type { AdminApiResult } from "./admin-api-client";
import type { AdminGalleryManagerContent } from "./admin-gallery-manager";
import {
  flushMicrotasks,
  getActiveHarness,
  HookHarness,
  withActiveHarness,
} from "./test-react-harness";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => {
      const h = getActiveHarness();
      return h ? h.useState(initial) : actual.useState(initial);
    },
    useRef: <T,>(initial: T) => {
      const h = getActiveHarness();
      return h ? h.useRef(initial) : actual.useRef(initial);
    },
    useMemo: <T,>(factory: () => T, deps: readonly unknown[]) => {
      const h = getActiveHarness();
      return h ? h.useMemo(factory, deps) : actual.useMemo(factory, deps);
    },
    useCallback: <T extends (...args: never[]) => unknown>(
      fn: T,
      deps: readonly unknown[],
    ) => {
      const h = getActiveHarness();
      return h ? h.useCallback(fn, deps) : actual.useCallback(fn, deps);
    },
    useEffect: (
      effect: () => void | (() => void),
      deps?: readonly unknown[],
    ) => {
      const h = getActiveHarness();
      return h ? h.useEffect(effect, deps) : actual.useEffect(effect, deps);
    },
  };
});

const apiMocks = vi.hoisted(() => ({
  listAdminCategories: vi.fn<() => Promise<AdminApiResult<AdminCategory[]>>>(),
  updateAdminCategory:
    vi.fn<
      (
        id: string,
        patch: Record<string, unknown>,
      ) => Promise<AdminApiResult<AdminCategory>>
    >(),
  getAdminProduct:
    vi.fn<(id: string) => Promise<AdminApiResult<AdminProductDetail>>>(),
  createAdminProduct:
    vi.fn<() => Promise<AdminApiResult<AdminProductDetail>>>(),
  updateAdminProduct:
    vi.fn<
      (
        id: string,
        patch: Record<string, unknown>,
      ) => Promise<AdminApiResult<AdminProductDetail>>
    >(),
  createAdminSize:
    vi.fn<
      (
        productId: string,
        input: Record<string, unknown>,
      ) => Promise<AdminApiResult<AdminSize>>
    >(),
  updateAdminSize:
    vi.fn<
      (
        productId: string,
        sizeId: string,
        patch: Record<string, unknown>,
      ) => Promise<AdminApiResult<AdminSize>>
    >(),
  uploadGalleryImage:
    vi.fn<
      (
        productId: string,
        file: File,
      ) => Promise<AdminApiResult<AdminProductDetail>>
    >(),
  uploadTemplateImage:
    vi.fn<
      (
        productId: string,
        file: File,
      ) => Promise<AdminApiResult<AdminTemplateImageUpload>>
    >(),
  createAdminTemplate: vi.fn(),
  updateAdminTemplate:
    vi.fn<
      (
        productId: string,
        templateId: string,
        patch: Record<string, unknown>,
      ) => Promise<AdminApiResult<AdminTemplate>>
    >(),
}));

vi.mock("./admin-api-client", () => apiMocks);

const routerMock = vi.hoisted(() => ({
  push: vi.fn<(href: string) => void>(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

const { AdminSizesEditor, AdminSizesEditorContent } =
  await import("./admin-sizes-editor");
const { AdminProductDetailPage, AdminProductDetailContent } =
  await import("./admin-product-detail-page");
const { AdminProductCreatePage, AdminProductCreateContent } =
  await import("./admin-product-create-page");
const { AdminGalleryManager } = await import("./admin-gallery-manager");
const { AdminTemplatesEditor, AdminTemplatesEditorContent } =
  await import("./admin-templates-editor");
const { AdminCategoriesPage, AdminCategoriesContent } =
  await import("./admin-categories-page");

const TS_1 = "2026-06-15T14:30:00.000Z";
const TS_2 = "2026-06-15T15:00:00.000Z";
const PRODUCT_A_ID = "00000000-0000-4000-8000-000000000002";
const PRODUCT_B_ID = "00000000-0000-4000-8000-000000000099";

const category: AdminCategory = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "canvas-wall-art",
  name: "Canvas & Wall Art",
  description: "",
  sortOrder: 0,
  active: true,
  createdAt: TS_1,
  updatedAt: TS_1,
};

const sizeA: AdminSize = {
  id: "00000000-0000-4000-8000-000000000011",
  label: "12 x 16 in",
  widthIn: 12,
  heightIn: 16,
  priceUsdCents: 4900,
  compareAtPriceUsdCents: null,
  currency: "USD",
  attributes: { finish: "Matte" },
  sortOrder: 0,
  active: true,
  createdAt: TS_1,
  updatedAt: TS_1,
};

const sizeB: AdminSize = {
  id: "00000000-0000-4000-8000-000000000012",
  label: "16 x 20 in",
  widthIn: 16,
  heightIn: 20,
  priceUsdCents: 7900,
  compareAtPriceUsdCents: null,
  currency: "USD",
  attributes: { finish: "Gloss" },
  sortOrder: 1,
  active: true,
  createdAt: TS_1,
  updatedAt: TS_1,
};

const STALE_MSG =
  "This record was updated elsewhere. Reload the latest version and try again.";

function renderContent<P extends object>(
  el: ReactElement<P>,
  Component: (props: P) => ReactElement,
): string {
  return withActiveHarness(null, () =>
    renderToStaticMarkup(Component(el.props)),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AdminSizesEditor real handler flows", () => {
  test("shows stale-write error and Reload latest when Archive hits 409 with edit form closed, and reload preserves other open edits", async () => {
    const harness = new HookHarness();
    let sizes = [sizeA, sizeB];
    const onReload = vi.fn(() => {
      sizes = [
        { ...sizeA, label: "12 x 16 in (server)", updatedAt: TS_2 },
        sizeB,
      ];
    });

    const render = () =>
      harness.render(() =>
        AdminSizesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          compareAtEnabled: false,
          sizes,
          onSizeCreated: () => undefined,
          onSizeUpdated: (updated) => {
            sizes = sizes.map((s) => (s.id === updated.id ? updated : s));
          },
          onReload,
        }),
      ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;

    // Open and edit sizeB so we verify reloading sizeA never wipes sizeB's draft.
    let el = render();
    el.props.onStartEdit(sizeB);
    el = render();
    el.props.onFieldChange("label", "16 x 20 in (dirty B)");
    el = render();

    // Archive sizeA (whose edit form is NOT open) -> API returns 409 stale_write.
    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });
    el.props.onToggleArchive(sizeA);
    await flushMicrotasks();

    el = render();
    const html = renderContent(el, AdminSizesEditorContent);
    expect(html).toContain(STALE_MSG);
    expect(html).toContain("Reload latest");

    // Clicking Reload latest refreshes sizeA and preserves sizeB's unsaved edit.
    el.props.onReload();
    expect(onReload).toHaveBeenCalledTimes(1);
    el = render();
    const afterReloadHtml = renderContent(el, AdminSizesEditorContent);
    expect(afterReloadHtml).toContain("16 x 20 in (dirty B)");
    expect(afterReloadHtml).toContain("12 x 16 in (server)");
    expect(afterReloadHtml).not.toContain(STALE_MSG);
  });

  test("successful Archive on one size preserves unsaved edits on other open sizes", async () => {
    const harness = new HookHarness();
    let sizes = [sizeA, sizeB];

    const render = () =>
      harness.render(() =>
        AdminSizesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          compareAtEnabled: false,
          sizes,
          onSizeCreated: () => undefined,
          onSizeUpdated: (updated) => {
            sizes = sizes.map((s) => (s.id === updated.id ? updated : s));
          },
          onReload: () => undefined,
        }),
      ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;

    let el = render();
    el.props.onStartEdit(sizeB);
    el = render();
    el.props.onFieldChange("label", "16 x 20 in (unsaved)");
    el = render();

    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: true,
      data: { ...sizeA, active: false, updatedAt: TS_2 },
    });
    el.props.onToggleArchive(sizeA);
    await flushMicrotasks();

    el = render();
    expect(el.props.editingKey).toBe(sizeB.id);
    expect(el.props.formValues?.label).toBe("16 x 20 in (unsaved)");
    expect(renderContent(el, AdminSizesEditorContent)).toContain("Inactive");
  });

  test("successful Archive on the currently edited size keeps form open, preserves edited field, and advances updatedAt", async () => {
    const harness = new HookHarness();
    let sizes = [sizeA];

    const render = () =>
      harness.render(() =>
        AdminSizesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          compareAtEnabled: false,
          sizes,
          onSizeCreated: () => undefined,
          onSizeUpdated: (updated) => {
            sizes = sizes.map((s) => (s.id === updated.id ? updated : s));
          },
          onReload: () => undefined,
        }),
      ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;

    let el = render();
    el.props.onStartEdit(sizeA);
    el = render();
    el.props.onFieldChange("label", "12 x 16 in (dirty A)");
    el = render();

    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: true,
      data: { ...sizeA, active: false, updatedAt: TS_2 },
    });
    el.props.onToggleArchive(sizeA);
    await flushMicrotasks();

    el = render();
    expect(el.props.editingKey).toBe(sizeA.id);
    expect(el.props.formValues?.label).toBe("12 x 16 in (dirty A)");
    expect(el.props.formValues?.active).toBe(false);

    // Subsequent save must send the advanced server updatedAt (TS_2), not stale TS_1.
    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: true,
      data: {
        ...sizeA,
        label: "12 x 16 in (dirty A)",
        active: false,
        updatedAt: "2026-06-15T15:10:00.000Z",
      },
    });
    el.props.onSubmit();
    await flushMicrotasks();
    expect(apiMocks.updateAdminSize).toHaveBeenLastCalledWith(
      PRODUCT_A_ID,
      sizeA.id,
      {
        expectedUpdatedAt: TS_2,
        label: "12 x 16 in (dirty A)",
      },
    );
  });

  test("Archive 409 while the size's own edit form is open shows conflict banner and preserves edits", async () => {
    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        AdminSizesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          compareAtEnabled: false,
          sizes: [sizeA],
          onSizeCreated: () => undefined,
          onSizeUpdated: () => undefined,
          onReload: () => undefined,
        }),
      ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;

    let el = render();
    el.props.onStartEdit(sizeA);
    el = render();
    el.props.onFieldChange("label", "12 x 16 in (unsaved conflict)");
    el = render();

    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });
    el.props.onToggleArchive(sizeA);
    await flushMicrotasks();

    el = render();
    expect(el.props.editingKey).toBe(sizeA.id);
    expect(el.props.formValues?.label).toBe("12 x 16 in (unsaved conflict)");
    expect(el.props.staleWrite).toBe(true);
    const html = renderContent(el, AdminSizesEditorContent);
    expect(html).toContain(STALE_MSG);
    expect(html).toContain("Reload latest");
  });
});

function makeProduct(
  overrides: Partial<AdminProductDetail> = {},
): AdminProductDetail {
  return {
    id: PRODUCT_A_ID,
    slug: "classic-canvas",
    name: "Classic Canvas",
    description: "Cotton canvas",
    productType: "canvas",
    purchaseMode: "buy",
    category: { id: category.id, slug: category.slug, name: category.name },
    sortOrder: 0,
    active: false,
    compareAtEnabled: false,
    imageKeys: [],
    images: [],
    sizes: [sizeA, sizeB],
    templates: [],
    createdAt: TS_1,
    updatedAt: TS_1,
    ...overrides,
  };
}

function findChildElement<P>(
  node: unknown,
  target: unknown,
): ReactElement<P> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findChildElement<P>(child, target);
      if (found) return found;
    }
    return null;
  }
  const el = node as ReactElement<{ children?: unknown }>;
  if (el.type === target) return el as unknown as ReactElement<P>;
  return findChildElement<P>(el.props?.children, target);
}

describe("AdminProductDetailPage real handler flows", () => {
  test("size Reload latest preserves product-form stale-write banner and prompt", async () => {
    const productA = makeProduct();
    apiMocks.getAdminProduct.mockResolvedValue({ ok: true, data: productA });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();

    // Edit product name and trigger real HTTP 409 stale_write on save.
    el.props.onFieldChange("name", "Locally Edited Product");
    el = render();
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });
    el.props.onSubmit();
    await flushMicrotasks();
    el = render();
    expect(el.props.staleWrite).toBe(true);
    expect(el.props.errorMessage).toBe(STALE_MSG);

    // Find the real onReload handler passed to AdminSizesEditor and invoke it.
    const contentTree = withActiveHarness(null, () =>
      AdminProductDetailContent(el.props),
    );
    const sizesEl = findChildElement<Parameters<typeof AdminSizesEditor>[0]>(
      contentTree,
      AdminSizesEditor,
    );
    if (!sizesEl) throw new Error("AdminSizesEditor not rendered.");

    sizesEl.props.onReload();
    el = render();
    await flushMicrotasks();
    el = render();

    // Product form banner/prompt must stay visible and unchanged.
    expect(el.props.staleWrite).toBe(true);
    expect(el.props.errorMessage).toBe(STALE_MSG);
    expect(el.props.formValues?.name).toBe("Locally Edited Product");
  });

  test("size Reload latest does not rebase product draft or hide future product 409 conflicts", async () => {
    const productA = makeProduct({
      name: "Original Product",
      description: "Old desc",
      updatedAt: TS_1,
    });
    const serverUpdatedProduct = makeProduct({
      name: "Original Product",
      description: "Changed remotely on server",
      sizes: [
        { ...sizeA, label: "12 x 16 in (fresh size)", updatedAt: TS_2 },
        sizeB,
      ],
      updatedAt: TS_2,
    });
    apiMocks.getAdminProduct
      .mockResolvedValueOnce({ ok: true, data: productA })
      .mockResolvedValueOnce({ ok: true, data: serverUpdatedProduct });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();

    // User edits product name, does NOT reload the product form.
    el.props.onFieldChange("name", "Local Name");
    el = render();

    // User clicks Reload latest inside AdminSizesEditor.
    const contentTree = withActiveHarness(null, () =>
      AdminProductDetailContent(el.props),
    );
    const sizesEl = findChildElement<Parameters<typeof AdminSizesEditor>[0]>(
      contentTree,
      AdminSizesEditor,
    );
    if (!sizesEl) throw new Error("AdminSizesEditor not rendered.");
    sizesEl.props.onReload();
    el = render();
    await flushMicrotasks();
    el = render();

    // Product untouched description MUST NOT have been silently rebased, and next save MUST send TS_1.
    expect(el.props.formValues?.description).toBe("Old desc");
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });
    el.props.onSubmit();
    await flushMicrotasks();
    expect(apiMocks.updateAdminProduct).toHaveBeenCalledWith(PRODUCT_A_ID, {
      expectedUpdatedAt: TS_1,
      name: "Local Name",
    });
    el = render();
    expect(el.props.staleWrite).toBe(true);
    // Size list DID refresh cleanly.
    expect(
      el.props.state.kind === "loaded"
        ? el.props.state.product.sizes[0]?.label
        : null,
    ).toBe("12 x 16 in (fresh size)");
  });

  test("switching productId resets draft, reloadCount, and banners so product A state never leaks into product B", async () => {
    const productA = makeProduct({
      id: PRODUCT_A_ID,
      name: "Product A",
      slug: "product-a",
      description: "Desc A",
    });
    const productB = makeProduct({
      id: PRODUCT_B_ID,
      name: "Product B",
      slug: "product-b",
      description: "Desc B",
      updatedAt: TS_2,
    });
    apiMocks.getAdminProduct.mockImplementation(async (id) => ({
      ok: true,
      data: id === PRODUCT_A_ID ? productA : productB,
    }));
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });

    const harness = new HookHarness();
    const render = (productId: string) => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render(PRODUCT_A_ID);
    await flushMicrotasks();
    el = render(PRODUCT_A_ID);

    // Edit product A and trigger a reload so reloadCount > 0.
    el.props.onFieldChange("name", "Dirty Product A Name");
    el = render(PRODUCT_A_ID);
    el.props.onRetry();
    el = render(PRODUCT_A_ID);
    await flushMicrotasks();
    el = render(PRODUCT_A_ID);
    expect(el.props.formValues?.name).toBe("Dirty Product A Name");

    // Switch to product B on the same mounted instance.
    el = render(PRODUCT_B_ID);
    expect(el.props.state.kind).toBe("loading");
    expect(el.props.formValues).toBeNull();

    await flushMicrotasks();
    el = render(PRODUCT_B_ID);
    expect(el.props.formValues?.name).toBe("Product B");
    expect(el.props.formValues?.slug).toBe("product-b");
    expect(el.props.formValues?.description).toBe("Desc B");
  });

  test("stale-write 409 on real product save shows banner, keeps dirty input, and Reload latest refreshes untouched fields", async () => {
    const productA = makeProduct({
      name: "Initial Name",
      description: "Old desc",
    });
    const serverLatest = makeProduct({
      name: "Initial Name",
      description: "New remote desc",
      updatedAt: TS_2,
    });
    apiMocks.getAdminProduct
      .mockResolvedValueOnce({ ok: true, data: productA })
      .mockResolvedValueOnce({ ok: true, data: serverLatest });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();

    el.props.onFieldChange("name", "My Dirty Product Name");
    el = render();
    el.props.onSubmit();
    await flushMicrotasks();
    el = render();

    const conflictHtml = renderContent(el, AdminProductDetailContent);
    expect(conflictHtml).toContain(STALE_MSG);
    expect(conflictHtml).toContain("Reload latest");
    expect(conflictHtml).toContain("My Dirty Product Name");

    el.props.onRetry();
    el = render();
    await flushMicrotasks();
    el = render();

    expect(el.props.formValues?.name).toBe("My Dirty Product Name");
    expect(el.props.formValues?.description).toBe("New remote desc");
    expect(el.props.staleWrite).toBe(false);
  });

  test("active product slug change requires real form confirmation before sending PATCH", async () => {
    const activeProduct = makeProduct({
      active: true,
      slug: "old-public-slug",
    });
    apiMocks.getAdminProduct.mockResolvedValue({
      ok: true,
      data: activeProduct,
    });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: true,
      data: { ...activeProduct, slug: "new-public-slug", updatedAt: TS_2 },
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();

    el.props.onFieldChange("slug", "new-public-slug");
    el = render();
    el.props.onSubmit();
    el = render();

    // Confirmation UI appears and NO API call occurs before confirmation.
    expect(apiMocks.updateAdminProduct).not.toHaveBeenCalled();
    const confirmHtml = renderContent(el, AdminProductDetailContent);
    expect(confirmHtml).toContain("public URL");
    expect(confirmHtml).toContain("Confirm slug change");
    expect(confirmHtml).toContain("Cancel slug change");

    // Cancelling hides confirmation without calling API.
    el.props.onCancelSlugChange?.();
    el = render();
    expect(apiMocks.updateAdminProduct).not.toHaveBeenCalled();
    expect(renderContent(el, AdminProductDetailContent)).not.toContain(
      "Confirm slug change",
    );

    // Re-submitting then confirming dispatches the PATCH.
    el.props.onSubmit();
    el = render();
    el.props.onConfirmSlugChange?.();
    await flushMicrotasks();

    expect(apiMocks.updateAdminProduct).toHaveBeenCalledTimes(1);
    expect(apiMocks.updateAdminProduct).toHaveBeenCalledWith(PRODUCT_A_ID, {
      expectedUpdatedAt: TS_1,
      slug: "new-public-slug",
    });
  });

  test("stale-write 409 on real size edit submit shows banner, keeps dirty input, and Reload latest refreshes untouched fields", async () => {
    let sizes = [sizeA];
    const onReload = vi.fn(() => {
      sizes = [{ ...sizeA, priceUsdCents: 6100, updatedAt: TS_2 }];
    });
    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });

    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        AdminSizesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          compareAtEnabled: false,
          sizes,
          onSizeCreated: () => undefined,
          onSizeUpdated: () => undefined,
          onReload,
        }),
      ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;

    let el = render();
    el.props.onStartEdit(sizeA);
    el = render();
    el.props.onFieldChange("label", "Dirty Size Label");
    el = render();
    el.props.onSubmit();
    await flushMicrotasks();
    el = render();

    const conflictHtml = renderContent(el, AdminSizesEditorContent);
    expect(conflictHtml).toContain(STALE_MSG);
    expect(conflictHtml).toContain("Reload latest");
    expect(conflictHtml).toContain("Dirty Size Label");

    el.props.onReload();
    expect(onReload).toHaveBeenCalledTimes(1);
    el = render();
    expect(el.props.formValues?.label).toBe("Dirty Size Label");
    expect(el.props.formValues?.priceDollars).toBe("61.00");
    expect(el.props.staleWrite).toBe(false);
  });

  test("non-admin and quote-mode mutation handlers send zero API requests", async () => {
    // Staff on AdminProductDetailPage cannot trigger updateAdminProduct.
    apiMocks.getAdminProduct.mockResolvedValue({
      ok: true,
      data: makeProduct(),
    });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });
    const detailHarness = new HookHarness();
    const renderDetail = () => {
      const el = detailHarness.render(() =>
        AdminProductDetailPage({ role: "staff", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      detailHarness.flushEffects();
      return el;
    };
    let detailEl = renderDetail();
    await flushMicrotasks();
    detailEl = renderDetail();
    detailEl.props.onSubmit();
    detailEl.props.onConfirmSlugChange?.();
    await flushMicrotasks();
    expect(apiMocks.updateAdminProduct).not.toHaveBeenCalled();

    // Staff on AdminSizesEditor cannot trigger create/update size API calls.
    const staffSizesHarness = new HookHarness();
    const staffSizesEl = staffSizesHarness.render(() =>
      AdminSizesEditor({
        role: "staff",
        productId: PRODUCT_A_ID,
        purchaseMode: "buy",
        compareAtEnabled: false,
        sizes: [sizeA],
        onSizeCreated: () => undefined,
        onSizeUpdated: () => undefined,
        onReload: () => undefined,
      }),
    ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;
    staffSizesEl.props.onSubmit();
    staffSizesEl.props.onToggleArchive(sizeA);
    await flushMicrotasks();
    expect(apiMocks.createAdminSize).not.toHaveBeenCalled();
    expect(apiMocks.updateAdminSize).not.toHaveBeenCalled();

    // Admin on a quote product cannot trigger size mutations via handler.
    const quoteSizesHarness = new HookHarness();
    const quoteSizesEl = quoteSizesHarness.render(() =>
      AdminSizesEditor({
        role: "admin",
        productId: PRODUCT_A_ID,
        purchaseMode: "quote",
        compareAtEnabled: false,
        sizes: [sizeA],
        onSizeCreated: () => undefined,
        onSizeUpdated: () => undefined,
        onReload: () => undefined,
      }),
    ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;
    quoteSizesEl.props.onSubmit();
    quoteSizesEl.props.onToggleArchive(sizeA);
    await flushMicrotasks();
    expect(apiMocks.createAdminSize).not.toHaveBeenCalled();
    expect(apiMocks.updateAdminSize).not.toHaveBeenCalled();

    // Staff on AdminProductCreatePage fetches no categories and creates nothing.
    apiMocks.listAdminCategories.mockClear();
    const createHarness = new HookHarness();
    const createEl = createHarness.render(() =>
      AdminProductCreatePage({ role: "staff" }),
    ) as ReactElement<Parameters<typeof AdminProductCreateContent>[0]>;
    createHarness.flushEffects();
    createEl.props.onSubmit();
    await flushMicrotasks();
    expect(apiMocks.listAdminCategories).not.toHaveBeenCalled();
    expect(apiMocks.createAdminProduct).not.toHaveBeenCalled();
  });
});

describe("AdminProductCreatePage real handler flows", () => {
  test("displays mapped slug_taken error when real form submit receives HTTP 409", async () => {
    const SLUG_TAKEN_MSG = "That slug is already in use by another product.";
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });
    apiMocks.createAdminProduct.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "slug_taken", status: 409, message: SLUG_TAKEN_MSG },
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductCreatePage({ role: "admin" }),
      ) as ReactElement<Parameters<typeof AdminProductCreateContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();

    el.props.onFieldChange("name", "Classic Canvas");
    el = render();
    el.props.onFieldChange("productType", "canvas");
    el = render();
    el.props.onSubmit();
    await flushMicrotasks();
    el = render();

    expect(apiMocks.createAdminProduct).toHaveBeenCalledTimes(1);
    expect(routerMock.push).not.toHaveBeenCalled();
    const html = renderContent(el, AdminProductCreateContent);
    expect(html).toContain(SLUG_TAKEN_MSG);
  });
});

describe("PR #63 gallery concurrent non-gallery changes (real save path)", () => {
  test("gallery upload detecting remote non-gallery edit shows stale notice, refreshes untouched fields, preserves dirty Name, and PATCH never overwrites Description", async () => {
    const initial = makeProduct({
      name: "Original Canvas",
      description: "Tab A old description",
      active: false,
      updatedAt: TS_1,
    });
    const afterRemoteAndUpload = makeProduct({
      name: "Original Canvas",
      description: "Tab B remote description",
      active: true,
      slug: "remote-active-slug",
      imageKeys: [`products/${PRODUCT_A_ID}/uploaded.webp`],
      images: [
        {
          key: `products/${PRODUCT_A_ID}/uploaded.webp`,
          url: "https://storage.invalid/uploaded.webp",
        },
      ],
      updatedAt: TS_2,
    });
    apiMocks.getAdminProduct.mockResolvedValue({ ok: true, data: initial });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();

    // Tab A edits Name only.
    el.props.onFieldChange("name", "Tab A Edited Name");
    el = render();

    // Tab A receives gallery upload response that ALSO contains Tab B's Description + active + slug.
    const tree = withActiveHarness(null, () =>
      AdminProductDetailContent(el.props),
    );
    const galleryEl = findChildElement<
      Parameters<typeof AdminGalleryManager>[0]
    >(tree, AdminGalleryManager);
    if (!galleryEl) throw new Error("AdminGalleryManager not rendered.");
    galleryEl.props.onProductUpdated(afterRemoteAndUpload);
    el = render();

    // Must show stale notice, preserve dirty Name, and refresh untouched Description/slug/active!
    expect(el.props.staleWrite).toBe(true);
    expect(el.props.errorMessage).toContain("updated elsewhere");
    expect(el.props.formValues?.name).toBe("Tab A Edited Name");
    expect(el.props.formValues?.description).toBe("Tab B remote description");
    expect(el.props.formValues?.active).toBe(true);
    expect(el.props.formValues?.slug).toBe("remote-active-slug");

    // Subsequent save sends ONLY Name + refreshed updatedAt — NEVER overwrites Tab B's Description!
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: true,
      data: {
        ...afterRemoteAndUpload,
        name: "Tab A Edited Name",
        updatedAt: "2026-06-15T15:10:00.000Z",
      },
    });
    el.props.onSubmit();
    await flushMicrotasks();
    expect(apiMocks.updateAdminProduct).toHaveBeenCalledWith(PRODUCT_A_ID, {
      expectedUpdatedAt: TS_2,
      name: "Tab A Edited Name",
    });
  });

  test("gallery upload with unchanged non-gallery fields does not show stale notice and uses updated timestamp", async () => {
    const initial = makeProduct({
      name: "Original Canvas",
      description: "Same description",
      updatedAt: TS_1,
    });
    const uploadedOnly = makeProduct({
      ...initial,
      imageKeys: [`products/${PRODUCT_A_ID}/uploaded.webp`],
      images: [
        {
          key: `products/${PRODUCT_A_ID}/uploaded.webp`,
          url: "https://storage.invalid/uploaded.webp",
        },
      ],
      updatedAt: TS_2,
    });
    apiMocks.getAdminProduct.mockResolvedValue({ ok: true, data: initial });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();
    el.props.onFieldChange("name", "Tab A Edited Name");
    el = render();

    const tree = withActiveHarness(null, () =>
      AdminProductDetailContent(el.props),
    );
    const galleryEl = findChildElement<
      Parameters<typeof AdminGalleryManager>[0]
    >(tree, AdminGalleryManager);
    if (!galleryEl) throw new Error("AdminGalleryManager not rendered.");
    galleryEl.props.onProductUpdated(uploadedOnly);
    el = render();

    expect(el.props.staleWrite).toBe(false);
    expect(el.props.errorMessage).toBeNull();
    expect(el.props.formValues?.name).toBe("Tab A Edited Name");

    // If a concurrent edit happens AFTER the upload, save still gets 409 stale_write.
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });
    el.props.onSubmit();
    await flushMicrotasks();
    expect(apiMocks.updateAdminProduct).toHaveBeenCalledWith(PRODUCT_A_ID, {
      expectedUpdatedAt: TS_2,
      name: "Tab A Edited Name",
    });
    el = render();
    expect(el.props.staleWrite).toBe(true);
  });

  test("slug confirmation uses fresh active/slug values brought back by gallery upload", async () => {
    const initial = makeProduct({
      active: false,
      slug: "old-slug",
      updatedAt: TS_1,
    });
    const remotelyActivated = makeProduct({
      ...initial,
      active: true,
      slug: "old-slug",
      imageKeys: [`products/${PRODUCT_A_ID}/uploaded.webp`],
      images: [
        {
          key: `products/${PRODUCT_A_ID}/uploaded.webp`,
          url: "https://storage.invalid/uploaded.webp",
        },
      ],
      updatedAt: TS_2,
    });
    apiMocks.getAdminProduct.mockResolvedValue({ ok: true, data: initial });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();
    el.props.onFieldChange("slug", "changed-slug");
    el = render();

    const tree = withActiveHarness(null, () =>
      AdminProductDetailContent(el.props),
    );
    const galleryEl = findChildElement<
      Parameters<typeof AdminGalleryManager>[0]
    >(tree, AdminGalleryManager);
    if (!galleryEl) throw new Error("AdminGalleryManager not rendered.");
    galleryEl.props.onProductUpdated(remotelyActivated);
    el = render();

    // Product is now active remotely -> submitting changed slug MUST trigger confirmation!
    el.props.onSubmit();
    el = render();
    expect(apiMocks.updateAdminProduct).not.toHaveBeenCalled();
    expect(el.props.confirmSlugChange).toBe(true);
  });

  test("upload failure never shows success, and reorder/remove send expectedUpdatedAt", async () => {
    const imgKey1 = `products/${PRODUCT_A_ID}/00000000-0000-4000-8000-000000000011.webp`;
    const imgKey2 = `products/${PRODUCT_A_ID}/00000000-0000-4000-8000-000000000012.webp`;
    const productWithImages = makeProduct({
      imageKeys: [imgKey1, imgKey2],
      images: [
        { key: imgKey1, url: "https://storage.invalid/1.webp" },
        { key: imgKey2, url: "https://storage.invalid/2.webp" },
      ],
      updatedAt: TS_2,
    });
    const onProductUpdated = vi.fn();

    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        AdminGalleryManager({
          role: "admin",
          product: productWithImages,
          disabled: false,
          onProductUpdated,
          onReload: () => undefined,
        }),
      ) as ReactElement<Parameters<typeof AdminGalleryManagerContent>[0]>;

    let el = render();
    const file = new File([new Uint8Array([1, 2, 3])], "too-big.png", {
      type: "image/png",
    });
    el.props.onSelectFile(file);
    await flushMicrotasks();
    el = render();

    // Upload returns 413 -> mapped message, NEVER shows success.
    apiMocks.uploadGalleryImage.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: {
        code: "payload_too_large",
        status: 413,
        message: "The request body is too large.",
      },
    });
    el.props.onUpload();
    await flushMicrotasks();
    el = render();
    expect(el.props.successMessage).toBeNull();
    expect(el.props.errorMessage).toBe("File is too large (max 8 MB)");
    expect(onProductUpdated).not.toHaveBeenCalled();

    // Reorder sends expectedUpdatedAt and swapped imageKeys.
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: true,
      data: productWithImages,
    });
    el.props.onMove(0, 1);
    await flushMicrotasks();
    expect(apiMocks.updateAdminProduct).toHaveBeenCalledWith(PRODUCT_A_ID, {
      imageKeys: [imgKey2, imgKey1],
      expectedUpdatedAt: TS_2,
    });

    // Remove sends expectedUpdatedAt and filtered imageKeys.
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: true,
      data: productWithImages,
    });
    el = render();
    el.props.onRemove(imgKey1);
    await flushMicrotasks();
    expect(apiMocks.updateAdminProduct).toHaveBeenLastCalledWith(PRODUCT_A_ID, {
      imageKeys: [imgKey2],
      expectedUpdatedAt: TS_2,
    });
  });
});

describe("PR #63 AdminTemplatesEditor draft isolation and preview retention", () => {
  const templateA: AdminTemplate = {
    id: "00000000-0000-4000-8000-000000000021",
    sizeId: null,
    variantLabel: "Template A",
    templateImageKey: `templates/${PRODUCT_A_ID}/00000000-0000-4000-8000-000000000031.png`,
    templateImageUrl: "https://storage.invalid/a.png",
    printArea: { x: 0, y: 0, width: 1200, height: 800 },
    bleedPx: 20,
    edgeMode: "wrap",
    thicknessMm: 38,
    material: "canvas",
    sortOrder: 0,
    active: true,
    createdAt: TS_1,
    updatedAt: TS_1,
  };
  const templateB: AdminTemplate = {
    ...templateA,
    id: "00000000-0000-4000-8000-000000000022",
    variantLabel: "Template B",
    templateImageKey: `templates/${PRODUCT_A_ID}/00000000-0000-4000-8000-000000000032.png`,
    sortOrder: 1,
  };

  test("switching drafts preserves uploaded preview and stored dimensions per draft", async () => {
    const uploadedA: AdminTemplateImageUpload = {
      key: `templates/${PRODUCT_A_ID}/00000000-0000-4000-8000-000000000099.png`,
      url: "https://storage.invalid/uploaded-a.png",
      width: 1800,
      height: 1200,
      downscaled: false,
    };
    apiMocks.uploadTemplateImage.mockResolvedValueOnce({
      ok: true,
      data: uploadedA,
    });

    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        AdminTemplatesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          sizes: [sizeA],
          templates: [templateA, templateB],
          onTemplateCreated: () => undefined,
          onTemplateUpdated: () => undefined,
          onReload: () => undefined,
        }),
      ) as ReactElement<Parameters<typeof AdminTemplatesEditorContent>[0]>;

    let el = render();
    el.props.onStartEdit(templateA);
    el = render();
    el.props.onSelectFile(
      new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" }),
    );
    el = render();
    el.props.onUpload();
    await flushMicrotasks();
    el = render();
    expect(el.props.uploadedPreview).toEqual(uploadedA);

    // Switch to Template B -> preview for B is null, NOT A's.
    el.props.onStartEdit(templateB);
    el = render();
    expect(el.props.uploadedPreview).toBeNull();

    // Switch back to Template A -> A's uploaded preview and stored dimensions MUST still be there.
    el.props.onStartEdit(templateA);
    el = render();
    expect(el.props.uploadedPreview).toEqual(uploadedA);
    expect(el.props.formValues?.width).toBe("1800");
    expect(el.props.formValues?.height).toBe("1200");
  });

  test("unrelated product reload does not silently rebase open template draft, while explicit template Reload latest does", async () => {
    let templates = [templateA, templateB];
    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        AdminTemplatesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          sizes: [sizeA],
          templates,
          onTemplateCreated: () => undefined,
          onTemplateUpdated: () => undefined,
          onReload: () => {
            templates = [
              {
                ...templateA,
                bleedPx: 55,
                material: "linen",
                updatedAt: TS_2,
              },
              templateB,
            ];
          },
        }),
      ) as ReactElement<Parameters<typeof AdminTemplatesEditorContent>[0]>;

    let el = render();
    el.props.onStartEdit(templateA);
    el = render();
    el.props.onFieldChange("variantLabel", "Template A (local)");
    el = render();

    // Simulate an unrelated parent/product reload supplying a newer server templateA.
    templates = [
      { ...templateA, bleedPx: 55, material: "linen", updatedAt: TS_2 },
      templateB,
    ];
    el = render();

    // Open draft MUST NOT be silently rebased yet!
    expect(el.props.formValues?.bleedPx).toBe("20");
    expect(el.props.formValues?.material).toBe("canvas");

    // Next save must still send TS_1 so server can reject with 409 stale_write.
    apiMocks.updateAdminTemplate.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });
    el.props.onSubmit();
    await flushMicrotasks();
    expect(apiMocks.updateAdminTemplate).toHaveBeenCalledWith(
      PRODUCT_A_ID,
      templateA.id,
      {
        expectedUpdatedAt: TS_1,
        variantLabel: "Template A (local)",
      },
    );
    el = render();
    expect(el.props.staleWrite).toBe(true);

    // Explicit Reload latest reconciles untouched fields while keeping dirty variantLabel.
    el.props.onReload();
    el = render();
    expect(el.props.formValues?.variantLabel).toBe("Template A (local)");
    expect(el.props.formValues?.bleedPx).toBe("55");
    expect(el.props.formValues?.material).toBe("linen");
    expect(el.props.staleWrite).toBe(false);
  });
});

describe("Parth review cleanup regressions (5 fixes)", () => {
  test("Issue 1 (product): Reload latest preserves dirty values on same-field conflict and blocks save until explicit overwrite confirmation", async () => {
    const initial = makeProduct({ name: "Original Name", updatedAt: TS_1 });
    const serverLatest = makeProduct({ name: "Remote Name", updatedAt: TS_2 });
    apiMocks.getAdminProduct
      .mockResolvedValueOnce({ ok: true, data: initial })
      .mockResolvedValueOnce({ ok: true, data: serverLatest });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();

    el.props.onFieldChange("name", "Local Name");
    el = render();
    el.props.onSubmit();
    await flushMicrotasks();
    el = render();

    // Reload latest sees that `name` changed both locally and on the server.
    el.props.onRetry();
    el = render();
    await flushMicrotasks();
    el = render();

    expect(el.props.formValues?.name).toBe("Local Name");
    const conflictHtml = renderContent(el, AdminProductDetailContent);
    expect(conflictHtml).toContain("Remote Name");
    expect(conflictHtml).toContain("Confirm overwrite");

    // Save must be blocked until overwrite is explicitly confirmed.
    apiMocks.updateAdminProduct.mockClear();
    el.props.onSubmit();
    await flushMicrotasks();
    expect(apiMocks.updateAdminProduct).not.toHaveBeenCalled();

    // Confirming overwrite explicitly sends the PATCH with refreshed expectedUpdatedAt.
    apiMocks.updateAdminProduct.mockResolvedValueOnce({
      ok: true,
      data: {
        ...serverLatest,
        name: "Local Name",
        updatedAt: "2026-06-15T15:10:00.000Z",
      },
    });
    const confirmProp = (el.props as { onConfirmOverwrite?: () => void })
      .onConfirmOverwrite;
    expect(confirmProp).toBeTypeOf("function");
    confirmProp?.();
    await flushMicrotasks();
    expect(apiMocks.updateAdminProduct).toHaveBeenCalledWith(PRODUCT_A_ID, {
      expectedUpdatedAt: TS_2,
      name: "Local Name",
    });
  });

  test("Issue 1 (categories): Reload latest preserves dirty values on same-field conflict and blocks save until explicit overwrite confirmation", async () => {
    const serverLatest: AdminCategory = {
      ...category,
      name: "Remote Category Name",
      updatedAt: TS_2,
    };
    apiMocks.listAdminCategories
      .mockResolvedValueOnce({ ok: true, data: [category] })
      .mockResolvedValueOnce({ ok: true, data: [serverLatest] });
    apiMocks.updateAdminCategory.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminCategoriesPage({ role: "admin" }),
      ) as ReactElement<Parameters<typeof AdminCategoriesContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();
    el.props.onStartEdit(category);
    el = render();
    el.props.onFieldChange(category.id, "name", "Local Category Name");
    el = render();
    el.props.onSubmit(category);
    await flushMicrotasks();
    el = render();

    el.props.onReloadCategory?.(category.id);
    el = render();
    await flushMicrotasks();
    el = render();

    const html = renderContent(el, AdminCategoriesContent);
    expect(html).toContain("Local Category Name");
    expect(html).toContain("Remote Category Name");
    expect(html).toContain("Confirm overwrite");

    apiMocks.updateAdminCategory.mockClear();
    el.props.onSubmit(serverLatest);
    await flushMicrotasks();
    expect(apiMocks.updateAdminCategory).not.toHaveBeenCalled();

    apiMocks.updateAdminCategory.mockResolvedValueOnce({
      ok: true,
      data: {
        ...serverLatest,
        name: "Local Category Name",
        updatedAt: "2026-06-15T15:10:00.000Z",
      },
    });
    const confirmCat = (
      el.props as { onConfirmOverwrite?: (c: AdminCategory) => void }
    ).onConfirmOverwrite;
    expect(confirmCat).toBeTypeOf("function");
    confirmCat?.(serverLatest);
    await flushMicrotasks();
    expect(apiMocks.updateAdminCategory).toHaveBeenCalledWith(category.id, {
      expectedUpdatedAt: TS_2,
      name: "Local Category Name",
    });
  });

  test("Issue 1 (sizes): Reload latest preserves dirty values on same-field conflict and blocks save until explicit overwrite confirmation", async () => {
    let sizes = [sizeA];
    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        AdminSizesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          compareAtEnabled: false,
          sizes,
          onSizeCreated: () => undefined,
          onSizeUpdated: () => undefined,
          onReload: () => {
            sizes = [{ ...sizeA, label: "Remote Size Label", updatedAt: TS_2 }];
          },
        }),
      ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;

    let el = render();
    el.props.onStartEdit(sizeA);
    el = render();
    el.props.onFieldChange("label", "Local Size Label");
    el = render();

    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });
    el.props.onSubmit();
    await flushMicrotasks();
    el = render();

    el.props.onReload();
    el = render();

    expect(el.props.formValues?.label).toBe("Local Size Label");
    const html = renderContent(el, AdminSizesEditorContent);
    expect(html).toContain("Remote Size Label");
    expect(html).toContain("Confirm overwrite");

    apiMocks.updateAdminSize.mockClear();
    el.props.onSubmit();
    await flushMicrotasks();
    expect(apiMocks.updateAdminSize).not.toHaveBeenCalled();

    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: true,
      data: {
        ...sizeA,
        label: "Local Size Label",
        updatedAt: "2026-06-15T15:10:00.000Z",
      },
    });
    const confirmSize = (el.props as { onConfirmOverwrite?: () => void })
      .onConfirmOverwrite;
    expect(confirmSize).toBeTypeOf("function");
    confirmSize?.();
    await flushMicrotasks();
    expect(apiMocks.updateAdminSize).toHaveBeenCalledWith(
      PRODUCT_A_ID,
      sizeA.id,
      { expectedUpdatedAt: TS_2, label: "Local Size Label" },
    );
  });

  test("Issue 1 (templates): Reload latest preserves dirty values on same-field conflict and blocks save until explicit overwrite confirmation", async () => {
    const templateA: AdminTemplate = {
      id: "00000000-0000-4000-8000-000000000021",
      sizeId: null,
      variantLabel: "Original Template",
      templateImageKey: `templates/${PRODUCT_A_ID}/00000000-0000-4000-8000-000000000031.png`,
      templateImageUrl: "https://storage.invalid/a.png",
      printArea: { x: 0, y: 0, width: 1200, height: 800 },
      bleedPx: 20,
      edgeMode: "wrap",
      thicknessMm: 38,
      material: "canvas",
      sortOrder: 0,
      active: true,
      createdAt: TS_1,
      updatedAt: TS_1,
    };
    let templates = [templateA];
    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        AdminTemplatesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          sizes: [sizeA],
          templates,
          onTemplateCreated: () => undefined,
          onTemplateUpdated: () => undefined,
          onReload: () => {
            templates = [
              {
                ...templateA,
                variantLabel: "Remote Template",
                updatedAt: TS_2,
              },
            ];
          },
        }),
      ) as ReactElement<Parameters<typeof AdminTemplatesEditorContent>[0]>;

    let el = render();
    el.props.onStartEdit(templateA);
    el = render();
    el.props.onFieldChange("variantLabel", "Local Template");
    el = render();

    apiMocks.updateAdminTemplate.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: STALE_MSG },
    });
    el.props.onSubmit();
    await flushMicrotasks();
    el = render();

    el.props.onReload();
    el = render();

    expect(el.props.formValues?.variantLabel).toBe("Local Template");
    const html = renderContent(el, AdminTemplatesEditorContent);
    expect(html).toContain("Remote Template");
    expect(html).toContain("Confirm overwrite");

    apiMocks.updateAdminTemplate.mockClear();
    el.props.onSubmit();
    await flushMicrotasks();
    expect(apiMocks.updateAdminTemplate).not.toHaveBeenCalled();

    apiMocks.updateAdminTemplate.mockResolvedValueOnce({
      ok: true,
      data: {
        ...templateA,
        variantLabel: "Local Template",
        updatedAt: "2026-06-15T15:10:00.000Z",
      },
    });
    const confirmTpl = (el.props as { onConfirmOverwrite?: () => void })
      .onConfirmOverwrite;
    expect(confirmTpl).toBeTypeOf("function");
    confirmTpl?.();
    await flushMicrotasks();
    expect(apiMocks.updateAdminTemplate).toHaveBeenCalledWith(
      PRODUCT_A_ID,
      templateA.id,
      { expectedUpdatedAt: TS_2, variantLabel: "Local Template" },
    );
  });

  test("Issue 3: size row A keeps its 409 message independently when row B also hits 409", async () => {
    const msgA = "Size A was updated elsewhere.";
    const msgB = "Size B was updated elsewhere.";
    let sizes = [sizeA, sizeB];
    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        AdminSizesEditor({
          role: "admin",
          productId: PRODUCT_A_ID,
          purchaseMode: "buy",
          compareAtEnabled: false,
          sizes,
          onSizeCreated: () => undefined,
          onSizeUpdated: () => undefined,
          onReload: () => {
            sizes = [{ ...sizeA, updatedAt: TS_2 }, sizeB];
          },
        }),
      ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;

    let el = render();
    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: msgA },
    });
    el.props.onToggleArchive(sizeA);
    await flushMicrotasks();

    el = render();
    apiMocks.updateAdminSize.mockResolvedValueOnce({
      ok: false,
      aborted: false,
      error: { code: "stale_write", status: 409, message: msgB },
    });
    el.props.onToggleArchive(sizeB);
    await flushMicrotasks();

    el = render();
    const htmlBoth = renderContent(el, AdminSizesEditorContent);
    expect(htmlBoth).toContain(msgA);
    expect(htmlBoth).toContain(msgB);

    // Reloading row A clears only row A's error and preserves row B's error.
    el.props.onReload();
    el = render();
    const htmlAfterA = renderContent(el, AdminSizesEditorContent);
    expect(htmlAfterA).not.toContain(msgA);
    expect(htmlAfterA).toContain(msgB);
  });

  test("Issue 4: rejects non-strict sortOrder values (1e2, 0x10) across create, product detail, size, and category forms", async () => {
    // Product create
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });
    for (const badSort of ["1e2", "0x10"]) {
      const createHarness = new HookHarness();
      const renderCreate = () => {
        const el = createHarness.render(() =>
          AdminProductCreatePage({ role: "admin" }),
        ) as ReactElement<Parameters<typeof AdminProductCreateContent>[0]>;
        createHarness.flushEffects();
        return el;
      };
      let cEl = renderCreate();
      await flushMicrotasks();
      cEl = renderCreate();
      cEl.props.onFieldChange("name", "Strict Product");
      cEl = renderCreate();
      cEl.props.onFieldChange("productType", "canvas");
      cEl = renderCreate();
      cEl.props.onFieldChange("sortOrder", badSort);
      cEl = renderCreate();
      cEl.props.onSubmit();
      await flushMicrotasks();
      cEl = renderCreate();
      expect(
        apiMocks.createAdminProduct,
        `create ${badSort}`,
      ).not.toHaveBeenCalled();
      expect(cEl.props.errorMessage, `create ${badSort}`).toContain(
        "whole number",
      );

      // Product detail
      apiMocks.getAdminProduct.mockResolvedValueOnce({
        ok: true,
        data: makeProduct(),
      });
      const detailHarness = new HookHarness();
      const renderDetail = () => {
        const el = detailHarness.render(() =>
          AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
        ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
        detailHarness.flushEffects();
        return el;
      };
      let dEl = renderDetail();
      await flushMicrotasks();
      dEl = renderDetail();
      dEl.props.onFieldChange("sortOrder", badSort);
      dEl = renderDetail();
      dEl.props.onSubmit();
      await flushMicrotasks();
      dEl = renderDetail();
      expect(
        apiMocks.updateAdminProduct,
        `detail ${badSort}`,
      ).not.toHaveBeenCalled();
      expect(dEl.props.errorMessage, `detail ${badSort}`).toContain(
        "whole number",
      );

      // Size editor
      const sizeHarness = new HookHarness();
      const renderSize = () =>
        sizeHarness.render(() =>
          AdminSizesEditor({
            role: "admin",
            productId: PRODUCT_A_ID,
            purchaseMode: "buy",
            compareAtEnabled: false,
            sizes: [sizeA],
            onSizeCreated: () => undefined,
            onSizeUpdated: () => undefined,
            onReload: () => undefined,
          }),
        ) as ReactElement<Parameters<typeof AdminSizesEditorContent>[0]>;
      let sEl = renderSize();
      sEl.props.onStartEdit(sizeA);
      sEl = renderSize();
      sEl.props.onFieldChange("sortOrder", badSort);
      sEl = renderSize();
      sEl.props.onSubmit();
      await flushMicrotasks();
      sEl = renderSize();
      expect(
        apiMocks.updateAdminSize,
        `size ${badSort}`,
      ).not.toHaveBeenCalled();
      expect(sEl.props.errorMessage, `size ${badSort}`).toContain(
        "whole number",
      );

      // Categories page
      const catHarness = new HookHarness();
      const renderCat = () => {
        const el = catHarness.render(() =>
          AdminCategoriesPage({ role: "admin" }),
        ) as ReactElement<Parameters<typeof AdminCategoriesContent>[0]>;
        catHarness.flushEffects();
        return el;
      };
      let catEl = renderCat();
      await flushMicrotasks();
      catEl = renderCat();
      catEl.props.onStartEdit(category);
      catEl = renderCat();
      catEl.props.onFieldChange(category.id, "sortOrder", badSort);
      catEl = renderCat();
      catEl.props.onSubmit(category);
      await flushMicrotasks();
      catEl = renderCat();
      expect(
        apiMocks.updateAdminCategory,
        `category ${badSort}`,
      ).not.toHaveBeenCalled();
      expect(catEl.props.errorMessage, `category ${badSort}`).toContain(
        "whole number",
      );
    }
  });

  test("Issue 5: captured handleProductUpdated reads the latest draft instead of a stale closure", async () => {
    const initial = makeProduct({
      description: "Initial desc",
      updatedAt: TS_1,
    });
    const afterReload = makeProduct({
      description: "Reloaded remote desc",
      updatedAt: TS_2,
    });
    const afterGalleryUpload = makeProduct({
      ...afterReload,
      imageKeys: [`products/${PRODUCT_A_ID}/new.webp`],
      images: [
        {
          key: `products/${PRODUCT_A_ID}/new.webp`,
          url: "https://storage.invalid/new.webp",
        },
      ],
      updatedAt: "2026-06-15T15:05:00.000Z",
    });
    apiMocks.getAdminProduct
      .mockResolvedValueOnce({ ok: true, data: initial })
      .mockResolvedValueOnce({ ok: true, data: afterReload });
    apiMocks.listAdminCategories.mockResolvedValue({
      ok: true,
      data: [category],
    });

    const harness = new HookHarness();
    const render = () => {
      const el = harness.render(() =>
        AdminProductDetailPage({ role: "admin", productId: PRODUCT_A_ID }),
      ) as ReactElement<Parameters<typeof AdminProductDetailContent>[0]>;
      harness.flushEffects();
      return el;
    };

    let el = render();
    await flushMicrotasks();
    el = render();

    // Capture callback BEFORE draft reloads to TS_2 ("Reloaded remote desc").
    const capturedOnProductUpdated = el.props.onProductUpdated;
    if (!capturedOnProductUpdated) {
      throw new Error("onProductUpdated callback missing.");
    }

    // Reload product so the latest draft now has "Reloaded remote desc" and TS_2.
    el.props.onRetry();
    el = render();
    await flushMicrotasks();
    el = render();
    expect(el.props.formValues?.description).toBe("Reloaded remote desc");

    // Fire the previously captured callback with only gallery fields added on top of afterReload.
    capturedOnProductUpdated(afterGalleryUpload);
    el = render();

    // Because latest draft already matches afterReload's non-gallery fields,
    // there must be NO false stale-write notice!
    expect(el.props.staleWrite).toBe(false);
    expect(el.props.errorMessage).toBeNull();
  });
});
