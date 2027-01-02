import { describe, expect, test } from "vitest";

import type { PublicSize } from "@/server/validators/catalog";

import {
  clampImageIndex,
  formatAttributeLabel,
  formatDimensions,
  formatEdgeModeLabel,
  formatUsdCents,
  getTemplatesForSize,
  getVariantsForSize,
  hasCompareAtPricing,
  resolveImageAlt,
  resolveSelectedSize,
  type PublicTemplate,
  type PublicVariant,
} from "./product-detail-helpers";

const SIZE_1: PublicSize = {
  id: "00000000-0000-4000-8000-000000000001",
  label: "8 × 10 in",
  attributes: { finish: "Matte" },
  widthIn: 8,
  heightIn: 10,
  priceUsdCents: 3900,
  currency: "USD",
};

const SIZE_2: PublicSize = {
  id: "00000000-0000-4000-8000-000000000002",
  label: "12 × 16 in, framed",
  attributes: { pack_size: "1", shape: "Rectangle" },
  widthIn: 12,
  heightIn: 16,
  priceUsdCents: 6600,
  compareAtUsdCents: 10000,
  discountPercent: 34,
  currency: "USD",
};

const templates: PublicTemplate[] = [
  {
    id: "00000000-0000-4000-8000-000000000011",
    sizeId: null,
    variantLabel: "Standard wrap",
    templateImageUrl: "https://storage.invalid/wrap.png",
    printArea: { x: 10, y: 20, width: 1200, height: 1600 },
    bleedPx: 24,
    edgeMode: "wrap",
    thicknessMm: 38,
    material: "canvas",
  },
  {
    id: "00000000-0000-4000-8000-000000000012",
    sizeId: SIZE_2.id,
    variantLabel: "Framed 12×16",
    templateImageUrl: "https://storage.invalid/frame.png",
    printArea: { x: 0, y: 0, width: 1000, height: 1333 },
    bleedPx: 12,
    edgeMode: "none",
    thicknessMm: null,
    material: null,
  },
];

describe("product-detail-helpers", () => {
  test("formats USD cents, attribute keys, dimensions, and edge modes", () => {
    expect(formatUsdCents(3900)).toBe("$39.00");
    expect(formatUsdCents(10000)).toBe("$100.00");
    expect(formatAttributeLabel("pack_size")).toBe("Pack size");
    expect(formatAttributeLabel("shape")).toBe("Shape");
    expect(formatDimensions(12, 16)).toBe("12 × 16 in");
    expect(formatEdgeModeLabel("wrap")).toBe("Gallery wrap");
    expect(formatEdgeModeLabel("mirror")).toBe("Mirror wrap");
    expect(formatEdgeModeLabel("none")).toBe("Standard edge");
  });

  test("detects compare-at pricing only when both optional fields exist", () => {
    expect(hasCompareAtPricing(SIZE_1)).toBe(false);
    expect(hasCompareAtPricing(SIZE_2)).toBe(true);
  });

  test("resolves requested size or falls back to the first active size", () => {
    expect(resolveSelectedSize([SIZE_1, SIZE_2], SIZE_2.id)).toBe(SIZE_2);
    expect(resolveSelectedSize([SIZE_1, SIZE_2], "missing-id")).toBe(SIZE_1);
    expect(resolveSelectedSize([SIZE_1, SIZE_2], undefined)).toBe(SIZE_1);
    expect(resolveSelectedSize([], SIZE_1.id)).toBeUndefined();
  });

  test("clamps gallery image indices safely", () => {
    expect(clampImageIndex(0, 0)).toBe(0);
    expect(clampImageIndex(-2, 3)).toBe(0);
    expect(clampImageIndex(1, 3)).toBe(1);
    expect(clampImageIndex(99, 3)).toBe(2);
    expect(clampImageIndex(Number.NaN, 3)).toBe(0);
  });

  test("filters templates to global (null) and matching sizeId", () => {
    expect(getTemplatesForSize(templates, SIZE_1.id)).toEqual([templates[0]]);
    expect(getTemplatesForSize(templates, SIZE_2.id)).toEqual(templates);
    expect(getTemplatesForSize(templates, undefined)).toEqual([templates[0]]);
  });

  test("filters build variants to global (null) and matching sizeId", () => {
    const variants: PublicVariant[] = [
      { label: "Standard", thicknessMm: 38, material: "canvas", sizeId: null },
      {
        label: "Framed 12x16",
        thicknessMm: 20,
        material: "wood",
        sizeId: SIZE_2.id,
      },
    ];
    expect(getVariantsForSize(variants, SIZE_1.id)).toEqual([variants[0]]);
    expect(getVariantsForSize(variants, SIZE_2.id)).toEqual(variants);
    expect(getVariantsForSize(variants, undefined)).toEqual([variants[0]]);
  });

  test("provides accessible alt fallback when image alt is blank", () => {
    expect(
      resolveImageAlt(
        { url: "https://storage.invalid/a.webp", alt: "Front" },
        "Canvas",
        0,
      ),
    ).toBe("Front");
    expect(
      resolveImageAlt(
        { url: "https://storage.invalid/a.webp", alt: "   " },
        "Canvas",
        1,
      ),
    ).toBe("Canvas image 2");
  });
});
