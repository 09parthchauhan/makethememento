import { describe, expect, test } from "vitest";

import {
  attributesEqual,
  computePreviewDiscount,
  formatCentsForInput,
  MAX_IMAGE_FILE_BYTES,
  parseAttributesMap,
  parseDollarsToCents,
  parsePlainDecimal,
  validateImageFileHint,
} from "./admin-pricing";

describe("parseDollarsToCents", () => {
  test("converts valid decimal strings with exact integer math", () => {
    expect(parseDollarsToCents("0.01")).toBe(1);
    expect(parseDollarsToCents("49")).toBe(4900);
    expect(parseDollarsToCents("49.5")).toBe(4950);
    expect(parseDollarsToCents("49.99")).toBe(4999);
    expect(parseDollarsToCents("19.99")).toBe(1999);
    expect(parseDollarsToCents("10000")).toBe(1_000_000);
    expect(parseDollarsToCents("10000.00")).toBe(1_000_000);
  });

  test("rejects zero, negatives, >2 decimals, exponent, partial, comma, and very long inputs", () => {
    for (const bad of [
      "",
      "   ",
      "0",
      "0.00",
      "-5",
      "+5",
      "+49.00",
      "12.345",
      "1.005",
      "1e3",
      "1E2",
      ".5",
      "5.",
      "1,000",
      "12,50",
      "9".repeat(100),
      "10000.01",
      "abc",
      "$12.00",
    ]) {
      expect(parseDollarsToCents(bad), `expected null for "${bad}"`).toBeNull();
    }
  });
});

describe("parsePlainDecimal", () => {
  test("accepts valid plain decimal dimension strings", () => {
    expect(parsePlainDecimal("0.01")).toBe(0.01);
    expect(parsePlainDecimal("12")).toBe(12);
    expect(parsePlainDecimal("12.5")).toBe(12.5);
    expect(parsePlainDecimal("16.25")).toBe(16.25);
    expect(parsePlainDecimal("9999.99")).toBe(9999.99);
    expect(parsePlainDecimal(" 8.50 ")).toBe(8.5);
  });

  test("rejects empty, zero, negatives, exponent, malformed, comma, and very long inputs", () => {
    for (const bad of [
      "",
      "   ",
      "0",
      "0.00",
      "-12",
      "+12",
      "+12.50",
      "1e3",
      "1E3",
      ".5",
      "5.",
      "1.005",
      "1,000",
      "12,5",
      "10000",
      "9".repeat(100),
      "abc",
      "12in",
    ]) {
      expect(parsePlainDecimal(bad), `expected null for "${bad}"`).toBeNull();
    }
  });
});

describe("formatCentsForInput", () => {
  test("formats integer cents cleanly as decimal strings", () => {
    expect(formatCentsForInput(1)).toBe("0.01");
    expect(formatCentsForInput(50)).toBe("0.50");
    expect(formatCentsForInput(4900)).toBe("49.00");
  });
});

describe("computePreviewDiscount", () => {
  test("uses exact backend integer floor formula", () => {
    expect(computePreviewDiscount(6600, 10000)).toBe(34);
    expect(computePreviewDiscount(8700, 10000)).toBe(13);
    expect(computePreviewDiscount(4900, 9800)).toBe(50);
    expect(computePreviewDiscount(5000, 5000)).toBeNull();
    expect(computePreviewDiscount(6000, 5000)).toBeNull();
    expect(computePreviewDiscount(null, 5000)).toBeNull();
    expect(computePreviewDiscount(5000, null)).toBeNull();
  });
});

describe("parseAttributesMap and attributesEqual", () => {
  test("accepts valid attribute rows and ignores fully empty rows", () => {
    const result = parseAttributesMap([
      { key: "shape", value: "Circle" },
      { key: "  ", value: "  " },
      { key: "pack_size", value: "3" },
    ]);
    expect(result).toEqual({
      ok: true,
      attributes: { shape: "Circle", pack_size: "3" },
    });
  });

  test("rejects reserved names, duplicate keys, >8 entries, and invalid keys", () => {
    expect(parseAttributesMap([{ key: "__proto__", value: "x" }]).ok).toBe(
      false,
    );
    expect(parseAttributesMap([{ key: "constructor", value: "x" }]).ok).toBe(
      false,
    );
    expect(
      parseAttributesMap([
        { key: "shape", value: "Circle" },
        { key: "shape", value: "Square" },
      ]).ok,
    ).toBe(false);
    expect(parseAttributesMap([{ key: "BadKey", value: "x" }]).ok).toBe(false);
    expect(
      parseAttributesMap(
        Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, value: "v" })),
      ).ok,
    ).toBe(false);
    expect(
      parseAttributesMap([{ key: "shape", value: "<b>no html</b>" }]).ok,
    ).toBe(false);
  });

  test("compares attribute maps independent of key order", () => {
    expect(attributesEqual({ a: "1", b: "2" }, { b: "2", a: "1" })).toBe(true);
    expect(attributesEqual({ a: "1" }, { a: "2" })).toBe(false);
    expect(attributesEqual({ a: "1" }, { a: "1", b: "2" })).toBe(false);
  });
});

describe("validateImageFileHint", () => {
  test("accepts JPEG, PNG, and WebP up to 8 MB", () => {
    expect(
      validateImageFileHint({ size: 1024, type: "image/jpeg" }),
    ).toBeNull();
    expect(
      validateImageFileHint({ size: MAX_IMAGE_FILE_BYTES, type: "image/png" }),
    ).toBeNull();
    expect(
      validateImageFileHint({ size: 2048, type: "image/webp" }),
    ).toBeNull();
  });

  test("rejects empty files, oversized files, and unsupported MIME types", () => {
    expect(
      validateImageFileHint({ size: 0, type: "image/png" }),
    ).not.toBeNull();
    expect(
      validateImageFileHint({
        size: MAX_IMAGE_FILE_BYTES + 1,
        type: "image/png",
      }),
    ).not.toBeNull();
    expect(
      validateImageFileHint({ size: 1024, type: "image/svg+xml" }),
    ).not.toBeNull();
  });
});
