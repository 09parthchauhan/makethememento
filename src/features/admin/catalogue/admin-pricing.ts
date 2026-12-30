import {
  adminSizeAttributesSchema,
  discountPercent,
} from "@/server/validators/catalog";

export const MAX_GALLERY_IMAGES = 10;
export const MAX_IMAGE_FILE_BYTES = 8 * 1024 * 1024;
export const MIN_GALLERY_SHORT_SIDE_PX = 1200;
export const MAX_TEMPLATE_CANVAS_PX = 2400;

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

const DOLLARS_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const MAX_DECIMAL_INPUT_LENGTH = 16;
const MIN_PRICE_CENTS = 1;
const MAX_PRICE_CENTS = 1_000_000;
const MAX_DIMENSION_IN = 9999.99;

/**
 * Exact decimal-string to integer-cents conversion (no floating point math).
 * Returns null for empty, zero, negative, >2 decimals, exponent, comma,
 * partial decimals, overly long strings, or > $10,000.00.
 */
export function parseDollarsToCents(input: string): number | null {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_DECIMAL_INPUT_LENGTH) {
    return null;
  }
  if (!DOLLARS_PATTERN.test(trimmed)) return null;
  const [dollarsPart = "0", centsPart = ""] = trimmed.split(".");
  const dollars = Number(dollarsPart);
  const cents = Number(centsPart.padEnd(2, "0"));
  if (!Number.isSafeInteger(dollars) || !Number.isSafeInteger(cents)) {
    return null;
  }
  const total = dollars * 100 + cents;
  if (total < MIN_PRICE_CENTS || total > MAX_PRICE_CENTS) return null;
  return total;
}

/**
 * Parses a plain positive decimal (up to 2 decimal places) for dimensions.
 * Rejects empty strings, exponent notation, partial decimals (.5, 5.), commas,
 * overly long strings, zero, negatives, and values above max.
 */
export function parsePlainDecimal(
  input: string,
  max: number = MAX_DIMENSION_IN,
): number | null {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_DECIMAL_INPUT_LENGTH) {
    return null;
  }
  if (!DOLLARS_PATTERN.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0 || value > max) return null;
  return value;
}

export function formatCentsForInput(cents: number): string {
  const whole = Math.floor(cents / 100);
  const rem = String(cents % 100).padStart(2, "0");
  return `${whole}.${rem}`;
}

/**
 * Uses the exact shared backend integer floor formula. Returns null unless
 * both prices are integers and compare-at is strictly above price.
 */
export function computePreviewDiscount(
  priceUsdCents: number | null,
  compareAtUsdCents: number | null,
): number | null {
  if (priceUsdCents === null || compareAtUsdCents === null) return null;
  if (
    !Number.isInteger(priceUsdCents) ||
    !Number.isInteger(compareAtUsdCents) ||
    priceUsdCents < MIN_PRICE_CENTS ||
    compareAtUsdCents <= priceUsdCents
  ) {
    return null;
  }
  return discountPercent(priceUsdCents, compareAtUsdCents);
}

export type AttributeDraftRow = {
  key: string;
  value: string;
};

export function parseAttributesMap(
  rows: readonly AttributeDraftRow[],
):
  | { ok: true; attributes: Record<string, string> }
  | { ok: false; message: string } {
  const map: Record<string, string> = {};
  const seen = new Set<string>();

  for (const row of rows) {
    const key = row.key.trim();
    const value = row.value.trim();
    if (key === "" && value === "") continue;
    if (key === "" || value === "") {
      return {
        ok: false,
        message: "Every attribute row must have both a name and a value.",
      };
    }
    if (seen.has(key)) {
      return {
        ok: false,
        message: `Duplicate attribute name "${key}".`,
      };
    }
    seen.add(key);
    // Reject reserved names explicitly before assigning to plain object.
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return {
        ok: false,
        message: `Attribute name "${key}" is reserved.`,
      };
    }
    map[key] = value;
  }

  const parsed = adminSizeAttributesSchema.safeParse(map);
  if (!parsed.success) {
    return {
      ok: false,
      message:
        "Attributes support up to 8 entries. Names: 1–32 lowercase letters/digits/underscores. Values: 1–64 plain characters (no < or >).",
    };
  }
  return { ok: true, attributes: parsed.data };
}

export function attributesEqual(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

/** Fast client-side UX hint only. Server magic-byte validation is authoritative. */
export function validateImageFileHint(file: {
  size: number;
  type: string;
}): string | null {
  if (file.size <= 0) return "The selected file is empty.";
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    return "Image file must be 8 MB or smaller.";
  }
  if (
    file.type !== "" &&
    !ALLOWED_IMAGE_MIME_TYPES.some((allowed) => allowed === file.type)
  ) {
    return "Only JPEG, PNG, and WebP images are supported.";
  }
  return null;
}

/** Validates decoded pixel dimensions against the 1200 px shorter-side rule. */
export function validateGalleryImageDimensions(
  width: number,
  height: number,
): string | null {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return "Could not read valid image dimensions.";
  }
  if (Math.min(width, height) < MIN_GALLERY_SHORT_SIDE_PX) {
    return `The shorter side must be at least ${MIN_GALLERY_SHORT_SIDE_PX} px.`;
  }
  return null;
}

/**
 * Reads image dimensions client-side via createImageBitmap when available.
 * Returns null when unavailable or unreadable so server validation remains authoritative.
 */
export async function readImageDimensions(
  file: Blob,
): Promise<{ width: number; height: number } | null> {
  if (typeof createImageBitmap !== "function") return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    return { width: bitmap.width, height: bitmap.height };
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

const GENERIC_INVALID_INPUT_MESSAGE =
  "Please review the entered fields and try again.";

/** Maps image upload HTTP errors to clear, safe admin-facing guidance. */
export function mapImageUploadError(error: {
  code: string;
  status: number;
  message: string;
}): string {
  if (error.status === 413 || error.code === "payload_too_large") {
    return "File is too large (max 8 MB)";
  }
  if (error.status === 415 || error.code === "unsupported_media_type") {
    return "Only PNG, JPEG or WebP images are accepted";
  }
  if (error.status === 400 || error.code === "invalid_input") {
    const trimmed = error.message.trim();
    if (trimmed.length > 0 && trimmed !== GENERIC_INVALID_INPUT_MESSAGE) {
      return trimmed;
    }
    return "The shorter side must be at least 1200 px";
  }
  return error.message;
}

export function reorderItems<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const copy = [...items];
  const [moved] = copy.splice(fromIndex, 1);
  if (moved !== undefined) copy.splice(toIndex, 0, moved);
  return copy;
}
