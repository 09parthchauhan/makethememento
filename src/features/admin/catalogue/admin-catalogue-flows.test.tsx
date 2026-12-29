import type * as ReactModule from "react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type {
  AdminCategory,
  AdminProductDetail,
  AdminSize,
} from "@/server/validators/catalog";

import type { AdminApiResult } from "./admin-api-client";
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
});
