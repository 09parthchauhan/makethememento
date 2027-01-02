import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { PublicProductSummary } from "@/server/validators/catalog";

import { CategoryCard } from "./category-card";
import {
  MotionReveal,
  clampRevealDelay,
  setupMotionReveal,
  shouldArmReveal,
  type MotionRevealWindow,
} from "./motion-reveal";
import { ProductCard } from "./product-card";

const BUY_PRODUCT_WITH_COMPARE: PublicProductSummary = {
  slug: "gallery-canvas",
  name: "Gallery Canvas Print",
  purchaseMode: "buy",
  imageUrl: "https://example.invalid/gallery-canvas.webp",
  fromPriceUsdCents: 4900,
  fromCompareAtUsdCents: 7000,
  fromDiscountPercent: 30,
  currency: "USD",
};

const BUY_PRODUCT_NO_IMAGE: PublicProductSummary = {
  slug: "desk-photo-block",
  name: "Desk Photo Block",
  purchaseMode: "buy",
  imageUrl: null,
  fromPriceUsdCents: 3200,
  currency: "USD",
};

const QUOTE_PRODUCT: PublicProductSummary = {
  slug: "custom-statue",
  name: "Custom Portrait Statue",
  purchaseMode: "quote",
  imageUrl: null,
  fromPriceUsdCents: null,
  currency: "USD",
};

describe("ProductCard", () => {
  test("displays server-provided price, compare-at price, and discount badge", () => {
    const html = renderToStaticMarkup(
      <ProductCard
        product={BUY_PRODUCT_WITH_COMPARE}
        eyebrow="Canvas Wall Art"
      />,
    );
    expect(html).toContain('href="/products/gallery-canvas"');
    expect(html).toContain("Gallery Canvas Print");
    expect(html).toContain("Canvas Wall Art");
    expect(html).toContain("$49.00");
    expect(html).toContain("$70.00");
    expect(html).toContain("Original price");
    expect(html).toContain("Save 30%");
    expect(html).toContain("Explore piece");
    expect(html).toContain('alt=""');
  });

  test("omits Save badge when server-valid discount rounds down to 0%", () => {
    const html = renderToStaticMarkup(
      <ProductCard
        product={{
          slug: "tiny-saving-canvas",
          name: "Tiny Saving Canvas",
          purchaseMode: "buy",
          imageUrl: null,
          fromPriceUsdCents: 999999,
          fromCompareAtUsdCents: 1000000,
          fromDiscountPercent: 0,
          currency: "USD",
        }}
      />,
    );
    expect(html).toContain("$9,999.99");
    expect(html).toContain("$10,000.00");
    expect(html).not.toContain("Save 0%");
  });

  test("renders honest placeholder when imageUrl is null", () => {
    const html = renderToStaticMarkup(
      <ProductCard product={BUY_PRODUCT_NO_IMAGE} aspect="square" />,
    );
    expect(html).toContain("Preview coming soon");
    expect(html).toContain("aspect-square");
    expect(html).not.toContain("<img");
    expect(html).toContain("$32.00");
    expect(html).not.toContain("Save ");
  });

  test("renders quote products without inventing prices", () => {
    const html = renderToStaticMarkup(<ProductCard product={QUOTE_PRODUCT} />);
    expect(html).toContain("Custom Quote");
    expect(html).toContain("Made to order");
    expect(html).toContain("Request a quote");
    expect(html).not.toContain("$");
    expect(html).not.toContain("From ");
  });
});

describe("CategoryCard", () => {
  test("renders featured layout with explicit metadata only", () => {
    const html = renderToStaticMarkup(
      <CategoryCard
        category={{
          slug: "canvas-wall-art",
          name: "Canvas Wall Art",
          description: "Museum-grade stretched canvas prints.",
        }}
        index="01"
        layout="featured"
        productCountLabel="4 pieces"
      />,
    );
    expect(html).toContain('href="/categories/canvas-wall-art"');
    expect(html).toContain("Canvas Wall Art");
    expect(html).toContain("Museum-grade stretched canvas prints.");
    expect(html).toContain("01");
    expect(html).toContain("4 pieces");
    expect(html).toMatch(
      /<a[^>]*class="[^"]*sm:grid sm:grid-cols-\[1\.15fr_1fr\]/,
    );
    expect(html).not.toContain("sm:contents");
  });

  test("omits item count when caller does not supply one", () => {
    const html = renderToStaticMarkup(
      <CategoryCard
        category={{
          slug: "home-lifestyle",
          name: "Home & Lifestyle",
          description: "Personalized keepsakes for everyday rooms.",
        }}
      />,
    );
    expect(html).toContain('href="/categories/home-lifestyle"');
    expect(html).toContain("Home &amp; Lifestyle");
    expect(html).not.toContain("pieces");
    expect(html).not.toContain("tabular-nums");
  });
});

describe("MotionReveal", () => {
  test("renders static visible state during SSR so content is never hidden", () => {
    const html = renderToStaticMarkup(
      <MotionReveal as="section" variant="slide-left" delayMs={180}>
        <p>Visible immediately</p>
      </MotionReveal>,
    );
    expect(html.startsWith("<section")).toBe(true);
    expect(html).toContain('data-reveal="static"');
    expect(html).toContain('data-reveal-variant="slide-left"');
    expect(html).toContain("--sf-reveal-delay:180ms");
    expect(html).toContain("Visible immediately");

    const source = readFileSync(
      join(process.cwd(), "src", "features", "storefront", "motion-reveal.tsx"),
      "utf8",
    );
    expect(source).toContain("useIsomorphicLayoutEffect");
    expect(source).toContain(
      'typeof window !== "undefined" ? useLayoutEffect : useEffect',
    );
    expect(source).toContain("[once, as]");
  });

  test("setupMotionReveal observes, unobserves when once=true, re-arms when once=false, and disconnects on cleanup", () => {
    function createFixture(
      options: {
        reducedMotion?: boolean;
        rectTop?: number;
        viewportHeight?: number;
      } = {},
    ) {
      let attr = "static";
      let callback: IntersectionObserverCallback | null = null;
      let observeCalls = 0;
      let unobserveCalls = 0;
      let disconnectCalls = 0;

      class FakeObserver {
        constructor(cb: IntersectionObserverCallback) {
          callback = cb;
        }
        observe() {
          observeCalls += 1;
        }
        unobserve() {
          unobserveCalls += 1;
        }
        disconnect() {
          disconnectCalls += 1;
        }
      }

      const element = {
        setAttribute(_name: string, value: string) {
          attr = value;
        },
        getBoundingClientRect() {
          return { top: options.rectTop ?? 1200 };
        },
      } as unknown as HTMLElement;

      const view = {
        innerHeight: options.viewportHeight ?? 800,
        matchMedia() {
          return { matches: options.reducedMotion ?? false };
        },
        IntersectionObserver: FakeObserver,
      } as unknown as MotionRevealWindow;

      return {
        element,
        view,
        state: () => attr,
        counts: () => ({ observeCalls, unobserveCalls, disconnectCalls }),
        trigger: (isIntersecting: boolean) => {
          callback?.(
            [{ isIntersecting } as IntersectionObserverEntry],
            {} as IntersectionObserver,
          );
        },
      };
    }

    // Reduced motion leaves element visible without creating an observer.
    const reduced = createFixture({ reducedMotion: true });
    const reducedCleanup = setupMotionReveal(reduced.element, {
      once: true,
      view: reduced.view,
    });
    expect(reduced.state()).toBe("visible");
    expect(reduced.counts().observeCalls).toBe(0);
    expect(reducedCleanup).toBeUndefined();

    // once=true arms, reveals, unobserves on intersect, and disconnects on cleanup.
    const onceFixture = createFixture();
    const onceCleanup = setupMotionReveal(onceFixture.element, {
      once: true,
      view: onceFixture.view,
    });
    expect(onceFixture.state()).toBe("armed");
    expect(onceFixture.counts().observeCalls).toBe(1);
    onceFixture.trigger(true);
    expect(onceFixture.state()).toBe("visible");
    expect(onceFixture.counts().unobserveCalls).toBe(1);
    onceCleanup?.();
    expect(onceFixture.counts().disconnectCalls).toBe(1);

    // once=false keeps observing, re-arms when leaving viewport, and disconnects on cleanup.
    const repeatFixture = createFixture();
    const repeatCleanup = setupMotionReveal(repeatFixture.element, {
      once: false,
      view: repeatFixture.view,
    });
    repeatFixture.trigger(true);
    expect(repeatFixture.state()).toBe("visible");
    expect(repeatFixture.counts().unobserveCalls).toBe(0);
    repeatFixture.trigger(false);
    expect(repeatFixture.state()).toBe("armed");
    repeatCleanup?.();
    expect(repeatFixture.counts().disconnectCalls).toBe(1);
  });

  test("clamps reveal delay safely", () => {
    expect(clampRevealDelay(-50)).toBe(0);
    expect(clampRevealDelay(Number.NaN)).toBe(0);
    expect(clampRevealDelay(145.6)).toBe(146);
    expect(clampRevealDelay(2400)).toBe(600);
  });

  test("arms only when motion is allowed, observer exists, and element is below fold", () => {
    expect(
      shouldArmReveal({
        hasIntersectionObserver: true,
        prefersReducedMotion: false,
        rectTop: 950,
        viewportHeight: 800,
      }),
    ).toBe(true);

    expect(
      shouldArmReveal({
        hasIntersectionObserver: true,
        prefersReducedMotion: true,
        rectTop: 950,
        viewportHeight: 800,
      }),
    ).toBe(false);

    expect(
      shouldArmReveal({
        hasIntersectionObserver: false,
        prefersReducedMotion: false,
        rectTop: 950,
        viewportHeight: 800,
      }),
    ).toBe(false);

    expect(
      shouldArmReveal({
        hasIntersectionObserver: true,
        prefersReducedMotion: false,
        rectTop: 320,
        viewportHeight: 800,
      }),
    ).toBe(false);

    expect(
      shouldArmReveal({
        hasIntersectionObserver: true,
        prefersReducedMotion: false,
        rectTop: 950,
        viewportHeight: 0,
      }),
    ).toBe(false);
  });
});
