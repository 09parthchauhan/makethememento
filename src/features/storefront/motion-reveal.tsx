"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export type MotionRevealVariant = "rise" | "fade" | "slide-left" | "scale";
export type MotionRevealElement = "div" | "section" | "article" | "li";

export type RevealDecisionInput = {
  hasIntersectionObserver: boolean;
  prefersReducedMotion: boolean;
  rectTop: number;
  viewportHeight: number;
};

/** Clamp stagger delays to a restrained editorial range (0–600ms). */
export function clampRevealDelay(delayMs: number): number {
  if (!Number.isFinite(delayMs) || delayMs <= 0) {
    return 0;
  }
  return Math.min(Math.round(delayMs), 600);
}

/**
 * Only arm a reveal animation when the browser supports IntersectionObserver,
 * motion is allowed, and the element starts below the initial fold so above-
 * the-fold and reduced-motion visitors never see hidden content.
 */
export function shouldArmReveal({
  hasIntersectionObserver,
  prefersReducedMotion,
  rectTop,
  viewportHeight,
}: RevealDecisionInput): boolean {
  if (!hasIntersectionObserver || prefersReducedMotion) {
    return false;
  }
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    return false;
  }
  return rectTop > viewportHeight * 0.96;
}

export type MotionRevealWindow = {
  innerHeight: number;
  matchMedia: (query: string) => { matches: boolean };
  IntersectionObserver: typeof IntersectionObserver;
};

/**
 * Arm and observe a reveal element. Returns a cleanup function that disconnects
 * the active IntersectionObserver (or undefined when no observer was created).
 */
export function setupMotionReveal(
  element: HTMLElement,
  {
    once = true,
    view = typeof window !== "undefined" ? window : null,
  }: {
    once?: boolean;
    view?: MotionRevealWindow | null;
  } = {},
): (() => void) | undefined {
  if (!view) {
    element.setAttribute("data-reveal", "visible");
    return undefined;
  }

  const prefersReducedMotion =
    typeof view.matchMedia === "function" &&
    view.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hasIntersectionObserver =
    typeof view.IntersectionObserver === "function";

  if (
    !shouldArmReveal({
      hasIntersectionObserver,
      prefersReducedMotion,
      rectTop: element.getBoundingClientRect().top,
      viewportHeight: view.innerHeight,
    })
  ) {
    element.setAttribute("data-reveal", "visible");
    return undefined;
  }

  element.setAttribute("data-reveal", "armed");

  const observer = new view.IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          element.setAttribute("data-reveal", "visible");
          if (once) {
            observer.unobserve(element);
          }
        } else if (!once) {
          element.setAttribute("data-reveal", "armed");
        }
      }
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
  );

  observer.observe(element);

  return () => {
    observer.disconnect();
  };
}

export function MotionReveal({
  as = "div",
  variant = "rise",
  delayMs = 0,
  once = true,
  className = "",
  children,
}: {
  as?: MotionRevealElement;
  variant?: MotionRevealVariant;
  delayMs?: number;
  once?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const clampedDelay = clampRevealDelay(delayMs);

  // Arm before browser paint on hydration/mount so below-the-fold elements
  // never flash visible before hiding for the scroll reveal, while SSR HTML
  // stays static and visible for no-JS visitors. Include `as` so changing the
  // rendered element tag disconnects the old observer and binds the new node.
  useIsomorphicLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    return setupMotionReveal(element, { once, view: window });
  }, [once, as]);

  const Component = as;
  const style =
    clampedDelay > 0
      ? ({ "--sf-reveal-delay": `${clampedDelay}ms` } as CSSProperties)
      : undefined;

  const setElementRef = (node: HTMLElement | null) => {
    ref.current = node;
  };

  return (
    <Component
      ref={setElementRef}
      data-reveal="static"
      data-reveal-variant={variant}
      style={style}
      className={className ? `sf-reveal ${className}` : "sf-reveal"}
    >
      {children}
    </Component>
  );
}
