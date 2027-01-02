import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { PublicProductDetail } from "@/server/validators/catalog";

import { ProductDetailPage } from "./product-detail-page";
import { ProductImageGallery } from "./product-image-gallery";
import { ProductSizeSelector } from "./product-size-selector";
import { ProductTemplatePreview } from "./product-template-preview";

const buyProduct: PublicProductDetail = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "classic-canvas",
  name: "Classic Cotton Canvas",
  description: "Printed on archival cotton.\nReady to hang.",
  productType: "canvas_wrap",
  purchaseMode: "buy",
  category: { slug: "canvas-wall-art", name: "Canvas & Wall Art" },
  images: [
    { url: "https://storage.invalid/front.webp", alt: "Front view" },
    { url: "https://storage.invalid/side.webp", alt: "Side depth view" },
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
  variants: [
    {
      label: "Gallery wrap",
      thicknessMm: 38,
      material: "cotton canvas",
      sizeId: null,
    },
  ],
  templates: [
    {
      id: "00000000-0000-4000-8000-000000000020",
      sizeId: null,
      variantLabel: "Gallery wrap",
      templateImageUrl: "https://storage.invalid/template.png",
      printArea: { x: 40, y: 60, width: 1200, height: 1600 },
      bleedPx: 30,
      edgeMode: "wrap",
      thicknessMm: 38,
      material: "cotton canvas",
    },
  ],
};

const quoteProduct: PublicProductDetail = {
  id: "00000000-0000-4000-8000-000000000002",
  slug: "custom-statue",
  name: "Custom Bust Sculpture",
  description: "Hand-finished keepsake sculpture.",
  productType: "sculpture",
  purchaseMode: "quote",
  category: { slug: "personalized-gifts", name: "Personalized Gifts" },
  images: [],
  sizes: [],
  variants: [],
  templates: [],
};

describe("ProductDetailPage", () => {
  test("renders product info, plain-text category breadcrumb, gallery, sizes, templates, and disabled Personalize CTA", () => {
    const html = renderToStaticMarkup(
      <ProductDetailPage
        product={buyProduct}
        initialSizeId={buyProduct.sizes[1]?.id}
      />,
    );

    // Breadcrumb has Home link and plain-text category (no broken /categories link).
    expect(html).toContain('href="/"');
    expect(html).not.toContain("/categories/canvas-wall-art");
    expect(html).toContain("Canvas &amp; Wall Art");
    expect(html).toContain("Classic Cotton Canvas");
    expect(html).toContain("Made to order");
    expect(html).toContain("canvas wrap");
    expect(html).toContain("Printed on archival cotton.");

    // Selected second size price + compare-at + integer discount % rendered.
    expect(html).toContain("$66.00");
    expect(html).toContain("$100.00");
    expect(html).toContain("34% off");
    expect(html).toContain("Frame color: Walnut");

    // Disabled future-integration CTA for buy products.
    expect(html).toContain("Personalize this product — Coming soon");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-disabled="true"/);

    // Template preview rendered with customer-friendly details and collapsible technical specs.
    expect(html).toContain("Finish &amp; print options");
    expect(html).toContain("Gallery wrap");
    expect(html).toContain("Technical print details");
    expect(html).toContain("1200 × 1600 at (40, 60)");
    expect(html).toContain("30 px");
    expect(html).toContain("overflow-x-clip");
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('role="radio"');
    expect(html).toContain('aria-checked="true"');
  });

  test("renders quote products with empty gallery fallback, no prices/sizes, and disabled Request quote CTA", () => {
    const html = renderToStaticMarkup(
      <ProductDetailPage product={quoteProduct} />,
    );

    expect(html).toContain("Custom Bust Sculpture");
    expect(html).toContain("Custom quote");
    expect(html).toContain("Quoted per request");
    expect(html).toContain("Photo coming soon");
    expect(html).toContain("Request a quote — Coming soon");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-disabled="true"/);
    expect(html).not.toContain("Choose size");
    expect(html).not.toContain("Print template specifications");
  });

  test("renders empty-size fallback cleanly if a buy product has no sizes", () => {
    const html = renderToStaticMarkup(
      <ProductSizeSelector
        purchaseMode="buy"
        sizes={[]}
        selectedSizeId={undefined}
        onSelectSize={() => undefined}
      />,
    );
    expect(html).toContain("No sizes are currently available");
  });

  test("renders full ProductDetailPage empty-size fallback for a buy product with no sizes", () => {
    const html = renderToStaticMarkup(
      <ProductDetailPage
        product={{ ...buyProduct, sizes: [], templates: [] }}
      />,
    );
    expect(html).toContain("Pricing is currently unavailable");
    expect(html).toContain("No sizes are currently available");
  });

  test("renders gallery thumbnails with accessible labels, roving tabindex, and rich live region", () => {
    const html = renderToStaticMarkup(
      <ProductImageGallery
        images={buyProduct.images}
        productName={buyProduct.name}
      />,
    );
    expect(html).toContain("1 / 2");
    expect(html).toContain("Image 1 of 2: Front view");
    expect(html).toContain(
      'aria-label="Classic Cotton Canvas gallery thumbnails"',
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain("View image 2 of 2: Side depth view");
  });

  test("omits template section when no templates match the selected size", () => {
    expect(
      renderToStaticMarkup(<ProductTemplatePreview templates={[]} />),
    ).toBe("");
  });
});
