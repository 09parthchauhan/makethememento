import { describe, expect, test } from "vitest";

import {
  buildActivationChecklist,
  formatAdminDateTime,
  formatUsdCents,
  normalizeDescription,
  slugifyProductName,
} from "./admin-format";

describe("admin formatting and helper utilities", () => {
  test("formats integer USD cents", () => {
    expect(formatUsdCents(0)).toBe("$0.00");
    expect(formatUsdCents(4900)).toBe("$49.00");
    expect(formatUsdCents(1299)).toBe("$12.99");
  });

  test("formats UTC ISO timestamps deterministically when timezone is supplied", () => {
    const output = formatAdminDateTime("2026-06-15T14:30:00.000Z", "UTC");
    expect(output).toContain("2026");
    expect(output).toContain("Jun");
    expect(output).toContain("15");
    expect(formatAdminDateTime("not-a-date", "UTC")).toBe("—");
  });

  test("normalizes CRLF and lone CR line endings to LF for description writes", () => {
    expect(normalizeDescription("Line 1\r\nLine 2\rLine 3")).toBe(
      "Line 1\nLine 2\nLine 3",
    );
  });

  test("slugifies product names into lowercase hyphen-separated slugs", () => {
    expect(slugifyProductName("Classic Canvas Print!")).toBe(
      "classic-canvas-print",
    );
    expect(slugifyProductName("3D Crystal Cube — Small")).toBe(
      "3d-crystal-cube-small",
    );
    expect(slugifyProductName("   ")).toBe("");
  });

  test("builds activation checklist separately for buy and quote products", () => {
    const buyMissing = buildActivationChecklist({
      purchaseMode: "buy",
      categoryActive: false,
      imageCount: 0,
      activeSizeCount: 0,
    });
    expect(buyMissing.canActivate).toBe(false);
    expect(buyMissing.items).toHaveLength(3);
    expect(buyMissing.items.every((item) => !item.met)).toBe(true);

    const quoteReady = buildActivationChecklist({
      purchaseMode: "quote",
      categoryActive: true,
      imageCount: 1,
      activeSizeCount: 0,
    });
    expect(quoteReady.canActivate).toBe(true);
    expect(quoteReady.items).toHaveLength(2);
    expect(quoteReady.items.every((item) => item.met)).toBe(true);
  });
});
