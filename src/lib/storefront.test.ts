import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

function extractLayerComponentsBlock(css: string): {
  inside: string;
  outside: string;
} {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const startMatch = /@layer\s+components\s*\{/.exec(withoutComments);
  if (!startMatch) {
    return { inside: "", outside: withoutComments.trim() };
  }

  const openBraceIndex = startMatch.index + startMatch[0].length - 1;
  let depth = 0;
  let closeBraceIndex = -1;

  for (let i = openBraceIndex; i < withoutComments.length; i += 1) {
    const char = withoutComments[i];
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        closeBraceIndex = i;
        break;
      }
    }
  }

  if (closeBraceIndex === -1) {
    return { inside: "", outside: withoutComments.trim() };
  }

  const inside = withoutComments.slice(openBraceIndex + 1, closeBraceIndex);
  const outside = (
    withoutComments.slice(0, startMatch.index) +
    withoutComments.slice(closeBraceIndex + 1)
  ).trim();

  return { inside, outside };
}

describe("src/lib/storefront.css foundations", () => {
  const css = readFileSync(
    join(process.cwd(), "src", "lib", "storefront.css"),
    "utf8",
  );
  const rootLayout = readFileSync(
    join(process.cwd(), "src", "app", "layout.tsx"),
    "utf8",
  );
  const footerSource = readFileSync(
    join(
      process.cwd(),
      "src",
      "features",
      "storefront",
      "storefront-footer.tsx",
    ),
    "utf8",
  );
  const { inside: componentsLayer, outside: unlayeredCss } =
    extractLayerComponentsBlock(css);

  test("is imported by the root layout immediately after src/lib/styles.css", () => {
    expect(rootLayout).toMatch(
      /import\s+["']@\/lib\/styles\.css["'];\s*\r?\nimport\s+["']@\/lib\/storefront\.css["'];/,
    );
  });

  test("wraps all stylesheet rules inside @layer components so Tailwind utilities can override defaults", () => {
    expect(css).toContain("@layer components {");
    expect(unlayeredCss).toBe("");
    expect(componentsLayer).toContain(".storefront-shell {");
    expect(componentsLayer).toContain(".sf-eyebrow {");
    expect(componentsLayer).toContain(".sf-reveal {");
    expect(componentsLayer).toContain("@keyframes sf-backdrop-in");
    expect(componentsLayer).toContain("@keyframes sf-drawer-in");
    expect(componentsLayer).toContain("@keyframes sf-spin");
    expect(componentsLayer).toContain(
      "@media (prefers-reduced-motion: reduce)",
    );
  });

  test("keeps footer eyebrow color overridable by its Tailwind text-color utility", () => {
    expect(footerSource).toContain(
      'className="sf-eyebrow text-[var(--sf-chocolate)]"',
    );
    expect(componentsLayer).toMatch(
      /\.sf-eyebrow\s*\{[^}]*color:\s*var\(--sf-ink-muted\);/,
    );
    expect(unlayeredCss).not.toContain(".sf-eyebrow");
  });

  test("scopes storefront tokens and styles under .storefront-shell", () => {
    expect(css).toContain(".storefront-shell {");
    expect(css).toContain("--sf-chocolate: var(--memento-chocolate, #99582a);");
    expect(css).toContain("--sf-camel: var(--memento-camel, #c99d68);");
    expect(css).toContain("--sf-papaya: var(--memento-papaya, #fdeecd);");
    expect(css).toContain("--sf-white: var(--memento-white, #ffffff);");
    expect(css).toContain("overflow-x: clip;");
    expect(css).toContain(".storefront-shell :focus-visible");
  });

  test("defines fluid editorial typography and expressive motion tokens", () => {
    expect(css).toContain("--sf-text-hero: clamp(");
    expect(css).toContain("--sf-text-display: clamp(");
    expect(css).toContain("--sf-text-section: clamp(");
    expect(css).toContain("--sf-ease-editorial:");
    expect(css).toContain("--sf-duration-editorial:");
  });

  test("keeps reveal content visible by default and respects reduced motion", () => {
    expect(css).toMatch(/\.sf-reveal\s*\{[^}]*opacity:\s*1;/);
    expect(css).toContain('.sf-reveal[data-reveal="armed"]');
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.storefront-shell \.sf-reveal\[data-reveal="armed"\][\s\S]*opacity:\s*1;[\s\S]*transform:\s*none;/,
    );
  });

  test("never leaks global html/body rules or font overrides", () => {
    expect(css).not.toContain("--font-sans:");
    expect(css).not.toMatch(/(^|\n)\s*body\s*\{/);
    expect(css).not.toMatch(/(^|\n)\s*html\s*\{/);
    expect(css).not.toContain("@theme");
  });

  test("does not load external font CDNs", () => {
    expect(css).not.toContain("fonts.googleapis.com");
    expect(css).not.toContain("@font-face");
  });

  test("preserves accessible selection, interactive border, and active nav indicator rules", () => {
    expect(componentsLayer).toMatch(
      /\.storefront-shell\s*::selection\s*\{[^}]*background-color:\s*var\(--sf-papaya\);[^}]*color:\s*var\(--sf-ink\);/,
    );
    expect(componentsLayer).toContain(
      "--sf-rule-strong: color-mix(in srgb, var(--sf-chocolate) 75%, transparent);",
    );
    expect(componentsLayer).toContain(
      '.sf-link-underline[aria-current="page"]::after',
    );
  });

  test("snaps armed reveals without fade-out and defines brand font fallbacks", () => {
    expect(componentsLayer).toMatch(
      /\.sf-reveal\[data-reveal="armed"\]\s*\{[^}]*transition:\s*none;/,
    );
    expect(componentsLayer).toMatch(
      /\.sf-reveal\[data-reveal="visible"\]\s*\{[^}]*transition:/,
    );
    expect(componentsLayer).toMatch(
      /--sf-font-display:\s*var\(\s*--memento-font-display,\s*"Gambetta",\s*"Iowan Old Style",\s*"Palatino Linotype",\s*Georgia,\s*serif\s*\);/,
    );
    expect(componentsLayer).toMatch(
      /--sf-font-body:\s*var\(\s*--memento-font-body,\s*"General Sans",\s*"Avenir Next",\s*"Segoe UI",\s*Arial,\s*sans-serif\s*\);/,
    );
  });
});
