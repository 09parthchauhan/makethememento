import "server-only";

import { createHash } from "node:crypto";

import sharp, { type Metadata, type OutputInfo } from "sharp";

import type { ProductImagePurpose } from "@/server/storage/buckets";

import { AdminCatalogError } from "../admin-catalog-errors";

export const IMAGE_LIMITS = {
  maxInputPixels: 40_000_000,
  maxEdgePx: 2400,
  minGalleryShortSidePx: 1200,
} as const;

export type DetectedImageType = "jpeg" | "png" | "webp";

export type ProcessedImage = {
  bytes: Buffer;
  contentType: "image/webp" | "image/png";
  width: number;
  height: number;
  byteLength: number;
  sha256: string;
  /** True when the longest side was reduced to the 2400 px cap. */
  downscaled: boolean;
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ascii = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

/** The image type from magic bytes alone; filename and client type are ignored. */
export function detectImageType(bytes: Uint8Array): DetectedImageType | null {
  if (PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") {
    return "webp";
  }
  return null;
}

const view = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Walks PNG chunks: no animation (acTL) and nothing after IEND. */
function pngIsPlain(bytes: Uint8Array): boolean {
  const data = view(bytes);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = data.getUint32(offset);
    const type = ascii(bytes, offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (end > bytes.length) return false;
    if (type === "acTL") return false;
    if (type === "IEND") return end === bytes.length;
    offset = end;
  }
  return false;
}

/** Walks JPEG segments and entropy-coded data: nothing may follow EOI. */
function jpegIsPlain(bytes: Uint8Array): boolean {
  const data = view(bytes);
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return false;
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd9) return offset + 2 === bytes.length;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (offset + 4 > bytes.length) return false;
    offset += 2 + data.getUint16(offset + 2);
    if (marker !== 0xda) continue;
    // Entropy-coded scan data: FF00 is a stuffed byte, FFD0-FFD7 are restart
    // markers; any other FFxx starts the next segment.
    while (offset + 1 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const next = bytes[offset + 1] ?? 0;
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) offset += 2;
      else if (next === 0xff) offset += 1;
      else break;
    }
  }
  return false;
}

/** RIFF size must cover the file exactly, and the VP8X animation flag is refused. */
function webpIsPlain(bytes: Uint8Array): boolean {
  if (bytes.length < 21) return false;
  if (view(bytes).getUint32(4, true) + 8 !== bytes.length) return false;
  const animated =
    ascii(bytes, 12, 16) === "VP8X" && ((bytes[20] ?? 0) & 0x02) !== 0;
  return !animated;
}

const structureChecks: Record<
  DetectedImageType,
  (bytes: Uint8Array) => boolean
> = { png: pngIsPlain, jpeg: jpegIsPlain, webp: webpIsPlain };

const invalid = () => new AdminCatalogError("invalid_input");

/**
 * Validates an untrusted upload and re-encodes it. Gallery images become
 * WebP, templates PNG. EXIF orientation is applied and all metadata (EXIF,
 * GPS, XMP, comments) is dropped because withMetadata is never called. The
 * original bytes are never returned.
 */
export async function processProductImage(
  input: Uint8Array,
  purpose: ProductImagePurpose,
): Promise<ProcessedImage> {
  const type = detectImageType(input);
  if (!type) throw new AdminCatalogError("unsupported_media_type");
  // Polyglots (trailing payloads) and animations are refused before decoding.
  if (!structureChecks[type](input)) throw invalid();

  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const options = {
    limitInputPixels: IMAGE_LIMITS.maxInputPixels,
    failOn: "error",
  } as const;

  let metadata: Metadata;
  try {
    metadata = await sharp(bytes, options).metadata();
  } catch {
    throw invalid();
  }
  const { width = 0, height = 0 } = metadata;
  if (
    metadata.format !== type ||
    (metadata.pages ?? 1) > 1 ||
    width < 1 ||
    height < 1 ||
    width * height > IMAGE_LIMITS.maxInputPixels
  ) {
    throw invalid();
  }
  if (
    purpose === "gallery" &&
    Math.min(width, height) < IMAGE_LIMITS.minGalleryShortSidePx
  ) {
    throw invalid();
  }

  const pipeline = sharp(bytes, options).rotate().resize({
    width: IMAGE_LIMITS.maxEdgePx,
    height: IMAGE_LIMITS.maxEdgePx,
    fit: "inside",
    withoutEnlargement: true,
  });
  let output: { data: Buffer; info: OutputInfo };
  try {
    output =
      purpose === "gallery"
        ? await pipeline
            .webp({ quality: 85 })
            .toBuffer({ resolveWithObject: true })
        : await pipeline.png().toBuffer({ resolveWithObject: true });
  } catch {
    throw invalid();
  }
  return {
    bytes: output.data,
    contentType: purpose === "gallery" ? "image/webp" : "image/png",
    width: output.info.width,
    height: output.info.height,
    byteLength: output.data.byteLength,
    sha256: createHash("sha256").update(output.data).digest("hex"),
    downscaled: Math.max(width, height) > IMAGE_LIMITS.maxEdgePx,
  };
}
