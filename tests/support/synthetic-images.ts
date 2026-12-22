import { crc32, deflateSync } from "node:zlib";

import sharp from "sharp";

// Synthetic, non-personal images for upload tests. Nothing here comes from a
// real camera or customer.

export const solid = (width: number, height: number, background = "#336699") =>
  sharp({ create: { width, height, channels: 3, background } });

export const pngImage = (width = 1200, height = 1300) =>
  solid(width, height).png().toBuffer();
export const jpegImage = (width = 1200, height = 1300) =>
  solid(width, height).jpeg().toBuffer();
export const webpImage = (width = 1200, height = 1300) =>
  solid(width, height).webp().toBuffer();
export const gifImage = (width = 1200, height = 1300) =>
  solid(width, height).gif().toBuffer();

/** A JPEG carrying EXIF with a synthetic GPS position and copyright text. */
export const jpegWithGps = (width = 1200, height = 1300) =>
  solid(width, height)
    .jpeg()
    .withExif({
      IFD0: { Copyright: "synthetic-exif-marker" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "1/1 2/1 3/1" },
    })
    .toBuffer();

/** Stored landscape with EXIF orientation 6 (displayed rotated to portrait). */
export const rotatedJpeg = (width: number, height: number) =>
  solid(width, height).jpeg().withMetadata({ orientation: 6 }).toBuffer();

export async function animatedImage(format: "webp" | "gif"): Promise<Buffer> {
  const a = await solid(1200, 1300, "#ff0000").png().toBuffer();
  const b = await solid(1200, 1300, "#00ff00").png().toBuffer();
  const joined = sharp([a, b], { join: { animated: true } });
  return format === "webp" ? joined.webp().toBuffer() : joined.gif().toBuffer();
}

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

export function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

/** A tiny file whose header claims width x height pixels (a decompression bomb). */
export function pngWithHeader(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.alloc(1024))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A valid PNG with an acTL chunk, which marks it as an animated PNG. */
export async function animatedPng(): Promise<Buffer> {
  const png = await pngImage();
  const afterHeader = 8 + 4 + 4 + 13 + 4;
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(2, 0);
  return Buffer.concat([
    png.subarray(0, afterHeader),
    pngChunk("acTL", actl),
    png.subarray(afterHeader),
  ]);
}

export const svgBytes = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1300"><script>alert(1)</script></svg>',
);
export const heicBytes = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from("ftypheic", "latin1"),
  Buffer.alloc(12),
]);
export const pdfBytes = Buffer.from("%PDF-1.4\n%synthetic\n1 0 obj\n");
export const textBytes = Buffer.from("plain text pretending to be a png");
export const scriptTrailer = Buffer.from("<script>alert(1)</script>");
export const zipTrailer = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.alloc(26),
]);
