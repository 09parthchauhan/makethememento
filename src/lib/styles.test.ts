import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

describe("src/lib/styles.css scope", () => {
  const css = readFileSync(
    join(process.cwd(), "src", "lib", "styles.css"),
    "utf8",
  );

  test("preserves brand theme tokens required by admin UI", () => {
    expect(css).toContain("--memento-chocolate: #99582a;");
    expect(css).toContain("--color-brand-chocolate");
    expect(css).toContain("@theme inline");
    expect(css).toContain("--memento-font-body:");
    expect(css).toMatch(
      /\.admin-catalogue-shell\s*\{[^}]*font-family:\s*var\(--memento-font-body\);/,
    );
  });

  test("does not override global @theme --font-sans", () => {
    expect(css).not.toContain("--font-sans:");
  });

  test("excludes unrelated storefront rules and site-wide body/reduced-motion overrides", () => {
    expect(css).not.toContain("memory-strip");
    expect(css).not.toContain("memento-hero-");
    expect(css).not.toContain("memento-marquee");
    expect(css).not.toContain("memento-section-reveal");
    expect(css).not.toContain(".editorial-image");
    expect(css).not.toMatch(/(^|\n)\s*body\s*\{/);
    expect(css).not.toMatch(/(^|\n)\s*html\s*\{/);
    expect(css).not.toContain("prefers-reduced-motion");
  });
});
