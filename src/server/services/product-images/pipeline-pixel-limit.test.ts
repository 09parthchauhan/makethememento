import sharp from "sharp";
import { describe, expect, test, vi } from "vitest";

import { pngWithHeader } from "../../../../tests/support/synthetic-images";

vi.mock("server-only", () => ({}));

type SharpOptions = Parameters<typeof sharp>[1];
const recorded = vi.hoisted(() => ({ options: [] as unknown[] }));

vi.mock("sharp", async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof sharp }>();
  const real = actual.default;
  const wrapped = (
    input: Parameters<typeof sharp>[0],
    options?: SharpOptions,
  ) => {
    recorded.options.push(options);
    return real(input, options);
  };
  return { ...actual, default: Object.assign(wrapped, real) };
});

const { IMAGE_LIMITS, processProductImage } = await import("./pipeline");

// A header-only PNG claims 8000 x 5001 pixels. The explicit width * height
// check in the pipeline also refuses it, so this test pins the sharp setting
// itself: every decode must carry limitInputPixels, and that setting must be
// what makes sharp refuse the image.
describe("sharp limitInputPixels", () => {
  test("every sharp call in the pipeline sets limitInputPixels, and sharp enforces it", async () => {
    const bomb = pngWithHeader(8000, 5001);
    await expect(processProductImage(bomb, "gallery")).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(recorded.options.length).toBeGreaterThan(0);
    for (const options of recorded.options) {
      expect(options).toMatchObject({
        limitInputPixels: IMAGE_LIMITS.maxInputPixels,
      });
    }

    await expect(
      sharp(bomb, recorded.options[0] as SharpOptions)
        .png()
        .toBuffer(),
    ).rejects.toThrow(/pixel limit/i);
    // Without the option sharp's own default (268 million pixels) would let
    // this image through to the decoder, so the limit is what refuses it.
    await expect(
      sharp(bomb, { failOn: "error" }).png().toBuffer(),
    ).rejects.not.toThrow(/pixel limit/i);
  });
});
