import type * as ReactModule from "react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import type { PublicProductDetail } from "@/server/validators/catalog";

import {
  getActiveHarness,
  HookHarness,
  withNoHarness,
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
    useCallback: <T extends (...args: never[]) => unknown>(
      fn: T,
      deps: readonly unknown[],
    ) => {
      const h = getActiveHarness();
      return h ? h.useCallback(fn, deps) : actual.useCallback(fn, deps);
    },
  };
});

const { ProductDetailPage } = await import("./product-detail-page");
const { ProductImageGallery } = await import("./product-image-gallery");
const { ProductSizeSelector } = await import("./product-size-selector");
const { ProductTemplatePreview } = await import("./product-template-preview");

type AnyProps = Record<string, unknown> & { children?: unknown };

function findElements(
  node: unknown,
  predicate: (el: ReactElement<AnyProps>) => boolean,
  out: ReactElement<AnyProps>[] = [],
): ReactElement<AnyProps>[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  const el = node as ReactElement<AnyProps>;
  if (predicate(el)) out.push(el);
  if (el.props?.children !== undefined) {
    findElements(el.props.children, predicate, out);
  }
  return out;
}

const sampleProduct: PublicProductDetail = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "classic-canvas",
  name: "Classic Cotton Canvas",
  description: "Printed on archival cotton.",
  productType: "canvas",
  purchaseMode: "buy",
  category: { slug: "canvas-wall-art", name: "Canvas & Wall Art" },
  images: [
    { url: "https://storage.invalid/front.webp", alt: "Front view" },
    { url: "https://storage.invalid/side.webp", alt: "Side depth view" },
    { url: "https://storage.invalid/back.webp", alt: "   " },
  ],
  sizes: [
    {
      id: "00000000-0000-4000-8000-000000000010",
      label: "8 × 10 in",
      attributes: { finish: "Matte" },
      widthIn: 8,
      heightIn: 10,
      priceUsdCents: 3900,
      currency: "USD",
    },
    {
      id: "00000000-0000-4000-8000-000000000011",
      label: "12 × 16 in, framed",
      attributes: { frame_color: "Walnut" },
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 6600,
      compareAtUsdCents: 10000,
      discountPercent: 34,
      currency: "USD",
    },
  ],
  variants: [],
  templates: [
    {
      id: "00000000-0000-4000-8000-000000000020",
      sizeId: null,
      variantLabel: "Gallery wrap",
      templateImageUrl: "https://storage.invalid/wrap.png",
      printArea: { x: 0, y: 0, width: 1200, height: 1600 },
      bleedPx: 24,
      edgeMode: "wrap",
      thicknessMm: 38,
      material: "cotton canvas",
    },
    {
      id: "00000000-0000-4000-8000-000000000021",
      sizeId: "00000000-0000-4000-8000-000000000011",
      variantLabel: "Walnut frame",
      templateImageUrl: "https://storage.invalid/walnut.png",
      printArea: { x: 10, y: 20, width: 1000, height: 1333 },
      bleedPx: 12,
      edgeMode: "none",
      thicknessMm: 25,
      material: "walnut",
    },
  ],
};

function makeKeyEvent(key: string) {
  return { key, preventDefault: vi.fn() };
}

describe("PDP interactive flows", () => {
  test("gallery thumbnail click, arrow/Home/End keys sync focus and selection, and live region announces full context", () => {
    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        ProductImageGallery({
          images: sampleProduct.images,
          productName: sampleProduct.name,
        }),
      );

    let tree = render();
    const thumbs = () =>
      findElements(
        tree,
        (el) => el.type === "button" && "aria-pressed" in el.props,
      );
    const focusSpies = [vi.fn(), vi.fn(), vi.fn()];

    // Attach ref spies so we verify arrow navigation moves DOM focus.
    thumbs().forEach((btn, idx) => {
      const refCb = btn.props.ref as ((node: unknown) => void) | undefined;
      refCb?.({ focus: focusSpies[idx] });
    });

    // Click thumbnail 2 directly.
    (thumbs()[1]?.props.onClick as () => void)();
    tree = render();
    expect(thumbs()[1]?.props["aria-pressed"]).toBe(true);
    expect(thumbs()[1]?.props.tabIndex).toBe(0);
    expect(thumbs()[0]?.props.tabIndex).toBe(-1);
    const liveAfterClick = findElements(
      tree,
      (el) => el.props.role === "status" && el.props["aria-live"] === "polite",
    )[0];
    expect(
      withNoHarness(() => renderToStaticMarkup(liveAfterClick as ReactElement)),
    ).toContain("Image 2 of 3: Side depth view");

    // ArrowRight moves to index 2 (empty alt -> safe fallback) and focuses button 2.
    const group = findElements(tree, (el) => el.props.role === "group")[0];
    const onKeyDown = group?.props.onKeyDown as (
      e: ReturnType<typeof makeKeyEvent>,
    ) => void;
    const rightEv = makeKeyEvent("ArrowRight");
    onKeyDown(rightEv);
    expect(rightEv.preventDefault).toHaveBeenCalledTimes(1);
    expect(focusSpies[2]).toHaveBeenCalledTimes(1);
    tree = render();
    const liveAfterRight = findElements(
      tree,
      (el) => el.props.role === "status" && el.props["aria-live"] === "polite",
    )[0];
    expect(
      withNoHarness(() => renderToStaticMarkup(liveAfterRight as ReactElement)),
    ).toContain("Image 3 of 3: Classic Cotton Canvas image 3");

    // Home -> index 0; End -> index 2; ArrowLeft -> index 1.
    onKeyDown(makeKeyEvent("Home"));
    expect(focusSpies[0]).toHaveBeenCalledTimes(1);
    tree = render();
    const group2 = findElements(tree, (el) => el.props.role === "group")[0];
    (group2?.props.onKeyDown as (e: ReturnType<typeof makeKeyEvent>) => void)(
      makeKeyEvent("End"),
    );
    expect(focusSpies[2]).toHaveBeenCalledTimes(2);
    tree = render();
    const group3 = findElements(tree, (el) => el.props.role === "group")[0];
    (group3?.props.onKeyDown as (e: ReturnType<typeof makeKeyEvent>) => void)(
      makeKeyEvent("ArrowLeft"),
    );
    expect(focusSpies[1]).toHaveBeenCalledTimes(1);
  });

  test("broken gallery image shows accessible fallback without error loop", () => {
    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        ProductImageGallery({
          images: sampleProduct.images,
          productName: sampleProduct.name,
        }),
      );

    let tree = render();
    const mainImg = findElements(
      tree,
      (el) =>
        typeof el.props.onError === "function" && el.props.priority === true,
    )[0];
    if (!mainImg) throw new Error("Main gallery image not found.");

    // Trigger onError twice: state stays stable and img is replaced by fallback.
    const onError = mainImg.props.onError as () => void;
    onError();
    onError();
    tree = render();

    const fallback = findElements(
      tree,
      (el) =>
        el.props.role === "img" &&
        String(el.props["aria-label"] ?? "").includes("Image unavailable"),
    );
    expect(fallback).toHaveLength(1);
    // Main image is no longer mounted, preventing repeated error loops.
    expect(
      findElements(
        tree,
        (el) =>
          typeof el.props.onError === "function" && el.props.priority === true,
      ),
    ).toHaveLength(0);
  });

  test("broken template thumbnail shows accessible Preview unavailable fallback", () => {
    const harness = new HookHarness();
    const render = () =>
      harness.render(() =>
        ProductTemplatePreview({
          templates: sampleProduct.templates,
          selectedSizeLabel: "12 × 16 in, framed",
        }),
      );

    let tree = render();
    const img = findElements(
      tree,
      (el) => typeof el.props.onError === "function",
    )[0];
    if (!img) throw new Error("Template image not found.");
    (img.props.onError as () => void)();
    tree = render();

    const html = withNoHarness(() => renderToStaticMarkup(tree));
    expect(html).toContain("Preview unavailable");
    expect(html).toContain("Preview unavailable for Gallery wrap");
  });

  test("size selection updates price, compare-at pricing, compatible templates, and radio focus", () => {
    const harness = new HookHarness();
    const render = () =>
      harness.render(() => ProductDetailPage({ product: sampleProduct }));

    let tree = render();
    const selector = findElements(
      tree,
      (el) => el.type === ProductSizeSelector,
    )[0];
    if (!selector) throw new Error("ProductSizeSelector not found.");

    // Initially first size ($39.00, only Gallery wrap template).
    const initialTemplates = findElements(
      tree,
      (el) => el.type === ProductTemplatePreview,
    )[0];
    expect(
      (
        initialTemplates?.props.templates as PublicProductDetail["templates"]
      ).map((t) => t.variantLabel),
    ).toEqual(["Gallery wrap"]);

    // Switch to second size ($66.00, $100.00 compare-at, 34% off, both templates).
    (selector.props.onSelectSize as (id: string) => void)(
      sampleProduct.sizes[1]?.id ?? "",
    );
    tree = render();
    const updatedTemplates = findElements(
      tree,
      (el) => el.type === ProductTemplatePreview,
    )[0];
    expect(
      (
        updatedTemplates?.props.templates as PublicProductDetail["templates"]
      ).map((t) => t.variantLabel),
    ).toEqual(["Gallery wrap", "Walnut frame"]);

    // Verify price block updated in rendered selector/page state.
    const priceSection = findElements(
      tree,
      (el) => el.props["aria-live"] === "polite",
    )[0];
    const priceHtml = withNoHarness(() =>
      renderToStaticMarkup(priceSection as ReactElement),
    );
    expect(priceHtml).toContain("$66.00");
    expect(priceHtml).toContain("$100.00");
    expect(priceHtml).toContain("34% off");

    // Verify radiogroup keyboard navigation focuses next option.
    const selectorHarness = new HookHarness();
    const onSelectSize = vi.fn();
    const sizeFocus = [vi.fn(), vi.fn()];
    const renderSelector = () =>
      selectorHarness.render(() =>
        ProductSizeSelector({
          purchaseMode: "buy",
          sizes: sampleProduct.sizes,
          selectedSizeId: sampleProduct.sizes[0]?.id,
          onSelectSize,
        }),
      );
    const sizeTree = renderSelector();
    const radios = findElements(sizeTree, (el) => el.props.role === "radio");
    radios.forEach((btn, idx) => {
      const refCb = btn.props.ref as ((node: unknown) => void) | undefined;
      refCb?.({ focus: sizeFocus[idx] });
    });
    const radiogroup = findElements(
      sizeTree,
      (el) => el.props.role === "radiogroup",
    )[0];
    (
      radiogroup?.props.onKeyDown as (
        e: ReturnType<typeof makeKeyEvent>,
      ) => void
    )(makeKeyEvent("ArrowRight"));
    expect(onSelectSize).toHaveBeenCalledWith(sampleProduct.sizes[1]?.id);
    expect(sizeFocus[1]).toHaveBeenCalledTimes(1);
  });
});
