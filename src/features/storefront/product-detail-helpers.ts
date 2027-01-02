import type {
  PublicProductDetail,
  PublicSize,
} from "@/server/validators/catalog";

export type PublicTemplate = PublicProductDetail["templates"][number];
export type PublicVariant = PublicProductDetail["variants"][number];
export type PublicProductImage = PublicProductDetail["images"][number];

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

/** Formats integer USD cents for display (authoritative value comes from API). */
export function formatUsdCents(cents: number): string {
  return usdFormatter.format(cents / 100);
}

/** Converts a lowercase snake_case attribute key into a readable display label. */
export function formatAttributeLabel(key: string): string {
  const words = key
    .trim()
    .split(/[_\s-]+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) return key;
  const sentence = words.join(" ");
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/** Formats physical size dimensions returned by the API. */
export function formatDimensions(widthIn: number, heightIn: number): string {
  return `${widthIn} × ${heightIn} in`;
}

/**
 * Type guard verifying both compare-at fields are present together, matching
 * the public catalogue contract (absent, never null, when disabled).
 */
export function hasCompareAtPricing(
  size: PublicSize,
): size is PublicSize & { compareAtUsdCents: number; discountPercent: number } {
  return (
    size.compareAtUsdCents !== undefined && size.discountPercent !== undefined
  );
}

/**
 * Selects the requested size when it exists in the API's active size list;
 * otherwise falls back to the first size in API sortOrder.
 */
export function resolveSelectedSize(
  sizes: readonly PublicSize[],
  requestedSizeId?: string | null,
): PublicSize | undefined {
  if (sizes.length === 0) return undefined;
  if (requestedSizeId) {
    const match = sizes.find((size) => size.id === requestedSizeId);
    if (match) return match;
  }
  return sizes[0];
}

/** Clamps a gallery thumbnail index safely into [0, imageCount - 1]. */
export function clampImageIndex(index: number, imageCount: number): number {
  if (imageCount <= 0) return 0;
  if (!Number.isFinite(index) || index < 0) return 0;
  const rounded = Math.trunc(index);
  return rounded >= imageCount ? imageCount - 1 : rounded;
}

/** Returns templates scoped to all sizes (sizeId: null) or the selected size. */
export function getTemplatesForSize(
  templates: readonly PublicTemplate[],
  sizeId: string | null | undefined,
): PublicTemplate[] {
  return templates.filter(
    (template) =>
      template.sizeId === null || (sizeId ? template.sizeId === sizeId : false),
  );
}

/** Returns build variants scoped to all sizes or the selected size. */
export function getVariantsForSize(
  variants: readonly PublicVariant[],
  sizeId: string | null | undefined,
): PublicVariant[] {
  return variants.filter(
    (variant) =>
      variant.sizeId === null || (sizeId ? variant.sizeId === sizeId : false),
  );
}

export function formatEdgeModeLabel(mode: PublicTemplate["edgeMode"]): string {
  switch (mode) {
    case "wrap":
      return "Gallery wrap";
    case "mirror":
      return "Mirror wrap";
    case "none":
      return "Standard edge";
  }
}

/** Safely returns an accessible alt text fallback without inventing claims. */
export function resolveImageAlt(
  image: PublicProductImage,
  productName: string,
  index: number,
): string {
  const trimmed = image.alt.trim();
  return trimmed.length > 0 ? trimmed : `${productName} image ${index + 1}`;
}
