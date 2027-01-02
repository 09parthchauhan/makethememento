import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { CatalogError } from "@/server/services/catalog-errors";
import type { PublicProductDetail } from "@/server/validators/catalog";

const mockNotFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("next/navigation", () => ({
  notFound: () => mockNotFound(),
}));

const mockGetProduct = vi.fn<(slug: string) => Promise<PublicProductDetail>>();
vi.mock("@/server/services/public-catalog", () => ({
  publicCatalog: () => ({
    getProduct: (slug: string) => mockGetProduct(slug),
  }),
}));

import ProductError from "./error";
import ProductLoading from "./loading";
import ProductNotFound from "./not-found";
import ProductPage, { generateMetadata } from "./page";

const product: PublicProductDetail = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "classic-canvas",
  name: "Classic Canvas",
  description: "Cotton canvas",
  productType: "canvas",
  purchaseMode: "buy",
  category: { slug: "canvas-wall-art", name: "Canvas & Wall Art" },
  images: [],
  sizes: [
    {
      id: "00000000-0000-4000-8000-000000000010",
      label: "8 × 10 in",
      attributes: {},
      widthIn: 8,
      heightIn: 10,
      priceUsdCents: 3900,
      currency: "USD",
    },
    {
      id: "00000000-0000-4000-8000-000000000011",
      label: "12 × 16 in",
      attributes: {},
      widthIn: 12,
      heightIn: 16,
      priceUsdCents: 5900,
      currency: "USD",
    },
  ],
  variants: [],
  templates: [],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/products/[slug] route", () => {
  test("calls notFound for malformed slugs without calling publicCatalog", async () => {
    await expect(
      ProductPage({
        params: Promise.resolve({ slug: "BAD_SLUG!!" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mockGetProduct).not.toHaveBeenCalled();
  });

  test("calls notFound when publicCatalog throws CatalogError(not_found)", async () => {
    mockGetProduct.mockRejectedValueOnce(new CatalogError("not_found"));
    await expect(
      ProductPage({
        params: Promise.resolve({ slug: "archived-item" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });

  test("renders ProductDetailPage keyed by product.id with validated product and requested sizeId", async () => {
    mockGetProduct.mockResolvedValueOnce(product);
    const element = await ProductPage({
      params: Promise.resolve({ slug: "classic-canvas" }),
      searchParams: Promise.resolve({ sizeId: product.sizes[1]?.id }),
    });
    expect(element.key).toBe(product.id);
    const html = renderToStaticMarkup(element);
    expect(mockGetProduct).toHaveBeenCalledWith("classic-canvas");
    expect(html).toContain("Classic Canvas");
    expect(html).toContain("$59.00");
  });

  test("falls back to first size when requested sizeId is invalid", async () => {
    mockGetProduct.mockResolvedValueOnce(product);
    const element = await ProductPage({
      params: Promise.resolve({ slug: "classic-canvas" }),
      searchParams: Promise.resolve({ sizeId: "not-a-valid-size-id" }),
    });
    expect(renderToStaticMarkup(element)).toContain("$39.00");
  });

  test("generateMetadata returns product title/description and handles missing slugs", async () => {
    mockGetProduct.mockResolvedValueOnce(product);
    const meta = await generateMetadata({
      params: Promise.resolve({ slug: "classic-canvas" }),
    });
    expect(meta).toEqual({
      title: "Classic Canvas",
      description: "Cotton canvas",
    });

    mockGetProduct.mockRejectedValueOnce(new CatalogError("not_found"));
    const missingMeta = await generateMetadata({
      params: Promise.resolve({ slug: "missing-slug" }),
    });
    expect(missingMeta).toEqual({ title: "Product not found" });
  });

  test("bubbles unexpected errors to the route error boundary", async () => {
    mockGetProduct.mockRejectedValueOnce(new CatalogError("data_failure"));
    await expect(
      ProductPage({
        params: Promise.resolve({ slug: "classic-canvas" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow(CatalogError);
  });

  test("renders loading with reduced-motion safeguard, not-found, and error boundary calling retry()", () => {
    const loadingHtml = renderToStaticMarkup(<ProductLoading />);
    expect(loadingHtml).toContain('aria-busy="true"');
    expect(loadingHtml).toContain("motion-reduce:animate-none");
    expect(renderToStaticMarkup(<ProductNotFound />)).toContain(
      "Product not found",
    );

    const retry = vi.fn();
    const reset = vi.fn();
    const errorTree = ProductError({
      error: new Error("boom"),
      reset,
      retry,
    });
    const findRetryButton = (node: unknown): (() => void) | undefined => {
      if (!node || typeof node !== "object") return undefined;
      if (Array.isArray(node)) {
        for (const child of node) {
          const hit = findRetryButton(child);
          if (hit) return hit;
        }
        return undefined;
      }
      if (!isValidElement(node)) return undefined;
      const el = node as ReactElement<{
        onClick?: () => void;
        children?: unknown;
      }>;
      if (el.type === "button" && el.props.children === "Try again") {
        return el.props.onClick;
      }
      return findRetryButton(el.props.children);
    };
    const onRetryClick = findRetryButton(errorTree);
    expect(onRetryClick).toBeTypeOf("function");
    onRetryClick?.();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });
});
