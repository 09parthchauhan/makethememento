import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { Button, ButtonLink } from "./button";
import { Container } from "./container";
import { formatUsdCents } from "./format-price";
import { IconButton } from "./icon-button";
import { SectionHeading } from "./section-heading";

describe("formatUsdCents", () => {
  test("formats integer USD cents for display", () => {
    expect(formatUsdCents(0)).toBe("$0.00");
    expect(formatUsdCents(4999)).toBe("$49.99");
    expect(formatUsdCents(125000, "USD")).toBe("$1,250.00");
  });

  test("rejects non-integer or negative amounts", () => {
    expect(() => formatUsdCents(-1)).toThrow(RangeError);
    expect(() => formatUsdCents(12.5)).toThrow(RangeError);
  });
});

describe("Container", () => {
  test("renders semantic tags and width variants", () => {
    const html = renderToStaticMarkup(
      <Container as="section" size="wide" className="py-8">
        <p>Body</p>
      </Container>,
    );
    expect(html.startsWith("<section")).toBe(true);
    expect(html).toContain("max-w-[var(--sf-max-wide)]");
    expect(html).toContain("px-[var(--sf-gutter)]");
    expect(html).toContain("py-8");
  });
});

describe("SectionHeading", () => {
  test("supports heading levels, eyebrows, split alignment, and action slot", () => {
    const html = renderToStaticMarkup(
      <SectionHeading
        id="featured"
        as="h1"
        size="display"
        align="split"
        eyebrow="Curated Gifts"
        title="Framed for keeps"
        description="Printed to order in the US."
        action={
          <ButtonLink href="/categories/canvas-wall-art">Shop</ButtonLink>
        }
      />,
    );
    expect(html).toContain('<h1 id="featured"');
    expect(html).toContain("sf-heading-display");
    expect(html).toContain("Curated Gifts");
    expect(html).toContain("Printed to order in the US.");
    expect(html).toContain('href="/categories/canvas-wall-art"');
    expect(html).toContain("sm:justify-between");
  });

  test("centers heading and description when align=center", () => {
    const html = renderToStaticMarkup(
      <SectionHeading align="center" title="Our craft" />,
    );
    expect(html).toContain("<h2");
    expect(html).toContain("text-center");
  });
});

describe("Button and ButtonLink", () => {
  test("renders variants and keeps loading state disabled and busy", () => {
    const primary = renderToStaticMarkup(
      <Button variant="primary">Save</Button>,
    );
    expect(primary).toContain('type="button"');
    expect(primary).toContain("sf-btn-sheen");
    expect(primary).toContain("bg-[var(--sf-chocolate)]");

    const secondary = renderToStaticMarkup(
      <Button variant="secondary" size="lg" fullWidth>
        Explore
      </Button>,
    );
    expect(secondary).toContain("border-[var(--sf-chocolate)]");
    expect(secondary).toContain("w-full");
    expect(secondary).toContain("min-h-12");

    const loading = renderToStaticMarkup(
      <Button loading loadingLabel="Saving...">
        Save
      </Button>,
    );
    expect(loading).toContain("disabled=");
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain("Saving...");
    expect(loading).toContain("sf-spinner");
  });

  test("renders accessible ButtonLink and forwards standard Link props", () => {
    const html = renderToStaticMarkup(
      <ButtonLink
        href="/products/classic-canvas"
        variant="inverse"
        size="sm"
        ariaLabel="View classic canvas"
        target="_blank"
        rel="noopener noreferrer"
        data-testid="canvas-link"
        onClick={() => undefined}
      >
        View
      </ButtonLink>,
    );
    expect(html).toContain('href="/products/classic-canvas"');
    expect(html).toContain('aria-label="View classic canvas"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('data-testid="canvas-link"');
    expect(html).not.toContain("ariaLabel");
    expect(html).toContain("bg-[var(--sf-white)]");

    const explicitAria = renderToStaticMarkup(
      <ButtonLink
        href="/products/classic-canvas"
        aria-label="Explicit label"
        ariaLabel="Fallback label"
      >
        View
      </ButtonLink>,
    );
    expect(explicitAria).toContain('aria-label="Explicit label"');
  });
});

describe("IconButton", () => {
  test("requires accessible label and forwards disclosure state", () => {
    const html = renderToStaticMarkup(
      <IconButton
        label="Open navigation menu"
        variant="ghost"
        size="lg"
        aria-expanded={false}
        aria-controls="mobile-nav"
      >
        <span aria-hidden="true">≡</span>
      </IconButton>,
    );
    expect(html).toContain('aria-label="Open navigation menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="mobile-nav"');
    expect(html).toContain("h-11 w-11");
  });
});
