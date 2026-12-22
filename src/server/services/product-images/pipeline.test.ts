import { createHash } from "node:crypto";

import sharp from "sharp";
import { describe, expect, test, vi } from "vitest";

import {
  animatedImage,
  animatedPng,
  gifImage,
  heicBytes,
  jpegImage,
  jpegWithGps,
  pdfBytes,
  pngImage,
  pngWithHeader,
  rotatedJpeg,
  scriptTrailer,
  svgBytes,
  textBytes,
  webpImage,
  zipTrailer,
} from "../../../../tests/support/synthetic-images";

vi.mock("server-only", () => ({}));

const { detectImageType, IMAGE_LIMITS, processProductImage } =
  await import("./pipeline");

const rejects = (bytes: Uint8Array, code: string, purpose = "gallery") =>
  expect(
    processProductImage(bytes, purpose as "gallery" | "template"),
  ).rejects.toMatchObject({ name: "AdminCatalogError", code });

describe("detectImageType (magic bytes only)", () => {
  test("recognises PNG, JPEG and WebP", async () => {
    expect(detectImageType(await pngImage(4, 4))).toBe("png");
    expect(detectImageType(await jpegImage(4, 4))).toBe("jpeg");
    expect(detectImageType(await webpImage(4, 4))).toBe("webp");
  });

  test("returns null for everything else", async () => {
    for (const bytes of [
      await gifImage(4, 4),
      svgBytes,
      heicBytes,
      pdfBytes,
      textBytes,
      new Uint8Array(),
    ]) {
      expect(detectImageType(bytes)).toBeNull();
    }
  });
});

describe("processProductImage", () => {
  test("limits are the agreed defaults", () => {
    expect(IMAGE_LIMITS).toEqual({
      maxInputPixels: 40_000_000,
      maxEdgePx: 2400,
      minGalleryShortSidePx: 1200,
    });
  });

  test.each([
    ["PNG", pngImage],
    ["JPEG", jpegImage],
    ["WebP", webpImage],
  ])("a %s gallery image is re-encoded to WebP", async (_label, make) => {
    const input = await make();
    const output = await processProductImage(input, "gallery");
    expect(output.contentType).toBe("image/webp");
    expect((await sharp(output.bytes).metadata()).format).toBe("webp");
    expect(Buffer.compare(output.bytes, input)).not.toBe(0);
    expect(output.byteLength).toBe(output.bytes.byteLength);
    expect(output.sha256).toBe(
      createHash("sha256").update(output.bytes).digest("hex"),
    );
    expect([output.width, output.height]).toEqual([1200, 1300]);
  });

  test("a template image is re-encoded to PNG, even from a JPEG", async () => {
    const input = await jpegImage(800, 600);
    const output = await processProductImage(input, "template");
    expect(output.contentType).toBe("image/png");
    expect((await sharp(output.bytes).metadata()).format).toBe("png");
    expect(Buffer.compare(output.bytes, input)).not.toBe(0);
  });

  test("EXIF (including GPS) is removed from the stored output", async () => {
    const input = await jpegWithGps();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    for (const purpose of ["gallery", "template"] as const) {
      const output = await processProductImage(input, purpose);
      const metadata = await sharp(output.bytes).metadata();
      expect(metadata.exif).toBeUndefined();
      expect(metadata.xmp).toBeUndefined();
      expect(output.bytes.includes("synthetic-exif-marker")).toBe(false);
    }
  });

  test("EXIF orientation is applied, then dropped", async () => {
    const output = await processProductImage(
      await rotatedJpeg(1300, 1200),
      "gallery",
    );
    expect([output.width, output.height]).toEqual([1200, 1300]);
    expect((await sharp(output.bytes).metadata()).orientation).toBeUndefined();
  });

  test("the longest side is capped at 2400 px without enlarging", async () => {
    const big = await processProductImage(
      await pngImage(3000, 2000),
      "gallery",
    );
    expect([big.width, big.height]).toEqual([2400, 1600]);
    const small = await processProductImage(
      await pngImage(300, 200),
      "template",
    );
    expect([small.width, small.height]).toEqual([300, 200]);
  });

  test("reports whether the image was downscaled", async () => {
    const big = await processProductImage(
      await pngImage(3000, 2000),
      "template",
    );
    expect(big.downscaled).toBe(true);
    const exact = await processProductImage(
      await pngImage(2400, 1000),
      "template",
    );
    expect([exact.width, exact.height, exact.downscaled]).toEqual([
      2400,
      1000,
      false,
    ]);
    const small = await processProductImage(
      await pngImage(300, 200),
      "template",
    );
    expect(small.downscaled).toBe(false);
  });

  test("gallery images need a shortest side of 1200 px; templates do not", async () => {
    await rejects(await pngImage(1199, 1600), "invalid_input");
    await expect(
      processProductImage(await pngImage(1199, 1600), "template"),
    ).resolves.toMatchObject({ contentType: "image/png" });
  });

  test.each([
    ["GIF", () => gifImage()],
    ["SVG", () => Promise.resolve(svgBytes)],
    ["HEIC", () => Promise.resolve(heicBytes)],
    ["PDF", () => Promise.resolve(pdfBytes)],
    ["a text file", () => Promise.resolve(textBytes)],
  ])("%s is rejected as unsupported_media_type", async (_label, make) => {
    await rejects(await make(), "unsupported_media_type");
    await rejects(await make(), "unsupported_media_type", "template");
  });

  test("an animated GIF is rejected", async () => {
    await rejects(await animatedImage("gif"), "unsupported_media_type");
  });

  test("an animated WebP is rejected", async () => {
    await rejects(await animatedImage("webp"), "invalid_input");
  });

  test("an animated PNG (acTL chunk) is rejected", async () => {
    await rejects(await animatedPng(), "invalid_input");
  });

  test("a decompression bomb is rejected from its header, quickly", async () => {
    const started = Date.now();
    await rejects(pngWithHeader(50_000, 50_000), "invalid_input");
    await rejects(pngWithHeader(8000, 5001), "invalid_input");
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test("zero-size, truncated and corrupt images are rejected", async () => {
    const jpeg = await jpegImage();
    await rejects(new Uint8Array(), "unsupported_media_type");
    await rejects(pngWithHeader(0, 0), "invalid_input");
    await rejects(
      jpeg.subarray(0, Math.floor(jpeg.length / 2)),
      "invalid_input",
    );
    const png = await pngImage();
    await rejects(
      Buffer.concat([png.subarray(0, 8), Buffer.from("garbage after magic")]),
      "invalid_input",
    );
  });

  test.each([
    ["PNG + script", pngImage, scriptTrailer],
    ["PNG + zip", pngImage, zipTrailer],
    ["JPEG + script", jpegImage, scriptTrailer],
    ["JPEG + zip", jpegImage, zipTrailer],
    ["WebP + zip", webpImage, zipTrailer],
  ])("a polyglot (%s) is rejected", async (_label, make, trailer) => {
    await rejects(Buffer.concat([await make(), trailer]), "invalid_input");
  });

  test("a JPEG with an embedded comment payload is re-encoded without it", async () => {
    const jpeg = await jpegImage();
    const payload = Buffer.from("<script>alert(1)</script>");
    const comment = Buffer.concat([
      Buffer.from([0xff, 0xfe, 0, payload.length + 2]),
      payload,
    ]);
    const input = Buffer.concat([
      jpeg.subarray(0, 2),
      comment,
      jpeg.subarray(2),
    ]);
    const output = await processProductImage(input, "gallery");
    expect(output.bytes.includes("<script>")).toBe(false);
  });
});
