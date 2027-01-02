import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { CATEGORY_SLUGS } from "@/server/validators/catalog";

import { StorefrontFooter } from "./storefront-footer";
import { StorefrontHeader } from "./storefront-header";
import {
  StorefrontMobileNav,
  activateMobileNavModal,
  getFocusableElements,
  restoreFocusToTrigger,
} from "./storefront-mobile-nav";
import { StorefrontShell } from "./storefront-shell";
import { buildCategoryLinks } from "./storefront-types";

type KeyDownListener = (event: KeyboardEvent) => void;
type FocusInListener = (event: FocusEvent) => void;

type FakeStyle = {
  overflow: string;
  display: string;
  visibility: string;
  getPropertyPriority: (property: string) => string;
  setProperty: (property: string, value: string, priority?: string) => void;
  removeProperty: (property: string) => string;
};

type FakeElement = {
  nodeType: number;
  tagName: string;
  tabIndex: number;
  isConnected: boolean;
  parentElement: FakeElement | null;
  children: FakeElement[];
  ownerDocument: FakeDocument;
  style: FakeStyle;
  focusCalls: number;
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  hasAttribute: (name: string) => boolean;
  contains: (target: unknown) => boolean;
  closest: (selector: string) => FakeElement | null;
  matches: (selector: string) => boolean;
  querySelectorAll: (selector: string) => FakeElement[];
  getClientRects: () => Array<{ width: number; height: number }>;
  compareDocumentPosition: (other: FakeElement) => number;
  focus: () => void;
  appendChild: (...nodes: FakeElement[]) => void;
};

type FakeDocument = {
  body: FakeElement;
  activeElement: FakeElement | null;
  defaultView: {
    getComputedStyle: (element: FakeElement) => {
      display: string;
      visibility: string;
    };
  };
  addEventListener: (
    type: string,
    listener: KeyDownListener | FocusInListener,
  ) => void;
  removeEventListener: (
    type: string,
    listener: KeyDownListener | FocusInListener,
  ) => void;
  dispatchKeyDown: (
    key: string,
    options?: { shiftKey?: boolean; defaultPrevented?: boolean },
  ) => {
    defaultPrevented: boolean;
    stopPropagationCalled: boolean;
  };
  dispatchFocusIn: (target: FakeElement | null) => void;
};

function createFakeStyle(initialOverflow = ""): FakeStyle {
  let overflow = initialOverflow;
  let overflowPriority = "";

  return {
    get overflow() {
      return overflow;
    },
    set overflow(value: string) {
      overflow = value;
      overflowPriority = "";
    },
    display: "block",
    visibility: "visible",
    getPropertyPriority(property: string) {
      return property === "overflow" ? overflowPriority : "";
    },
    setProperty(property: string, value: string, priority = "") {
      if (property === "overflow") {
        overflow = value;
        overflowPriority = priority;
      }
    },
    removeProperty(property: string) {
      if (property === "overflow") {
        const previous = overflow;
        overflow = "";
        overflowPriority = "";
        return previous;
      }
      return "";
    },
  };
}

function createFakeDocument(initialOverflow = ""): FakeDocument {
  const keyDownListeners = new Set<KeyDownListener>();
  const focusInListeners = new Set<FocusInListener>();

  const doc: FakeDocument = {
    body: undefined as unknown as FakeElement,
    activeElement: null,
    defaultView: {
      getComputedStyle(element) {
        return {
          display: element.style.display,
          visibility: element.style.visibility,
        };
      },
    },
    addEventListener(type, listener) {
      if (type === "keydown") {
        keyDownListeners.add(listener as KeyDownListener);
      } else if (type === "focusin") {
        focusInListeners.add(listener as FocusInListener);
      }
    },
    removeEventListener(type, listener) {
      if (type === "keydown") {
        keyDownListeners.delete(listener as KeyDownListener);
      } else if (type === "focusin") {
        focusInListeners.delete(listener as FocusInListener);
      }
    },
    dispatchKeyDown(key, options = {}) {
      let defaultPrevented = options.defaultPrevented ?? false;
      let stopPropagationCalled = false;
      const event = {
        key,
        shiftKey: options.shiftKey ?? false,
        get defaultPrevented() {
          return defaultPrevented;
        },
        preventDefault() {
          defaultPrevented = true;
        },
        stopPropagation() {
          stopPropagationCalled = true;
        },
      };

      for (const listener of Array.from(keyDownListeners)) {
        listener(event as unknown as KeyboardEvent);
      }

      return { defaultPrevented, stopPropagationCalled };
    },
    dispatchFocusIn(target) {
      doc.activeElement = target;
      const event = { target };
      for (const listener of Array.from(focusInListeners)) {
        listener(event as unknown as FocusEvent);
      }
    },
  };

  doc.body = createFakeElement(doc, "body");
  doc.body.style = createFakeStyle(initialOverflow);
  return doc;
}

function collectPreOrder(root: FakeElement, out: FakeElement[]): void {
  out.push(root);
  for (const child of root.children) {
    collectPreOrder(child, out);
  }
}

function matchesSimpleSelector(
  element: FakeElement,
  selector: string,
): boolean {
  const trimmed = selector.trim();
  if (trimmed === ":disabled") {
    return element.hasAttribute("disabled");
  }
  if (trimmed === "[inert]") {
    return element.hasAttribute("inert");
  }
  if (trimmed === "[hidden]") {
    return element.hasAttribute("hidden");
  }
  if (trimmed === '[aria-hidden="true"]') {
    return element.getAttribute("aria-hidden") === "true";
  }
  return false;
}

function isCandidateInSelector(element: FakeElement): boolean {
  const tag = element.tagName;
  const tabIndexAttr = element.getAttribute("tabindex");
  const isNegativeTabIndex = tabIndexAttr === "-1";

  if (
    (tag === "A" || tag === "AREA") &&
    element.hasAttribute("href") &&
    element.getAttribute("aria-disabled") !== "true" &&
    !isNegativeTabIndex
  ) {
    return true;
  }
  if (
    (tag === "BUTTON" ||
      tag === "SELECT" ||
      tag === "TEXTAREA" ||
      tag === "SUMMARY" ||
      tag === "IFRAME") &&
    !element.hasAttribute("disabled") &&
    !isNegativeTabIndex
  ) {
    return true;
  }
  if (
    tag === "INPUT" &&
    !element.hasAttribute("disabled") &&
    element.getAttribute("type") !== "hidden" &&
    !isNegativeTabIndex
  ) {
    return true;
  }
  if (tabIndexAttr !== null && !isNegativeTabIndex) {
    return true;
  }
  return false;
}

function createFakeElement(
  doc: FakeDocument,
  tagName: string,
  options: {
    attrs?: Record<string, string>;
    tabIndex?: number;
    hasRects?: boolean;
    isConnected?: boolean;
  } = {},
): FakeElement {
  const attrs = new Map<string, string>();
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      attrs.set(key.toLowerCase(), value);
    }
  }

  const hasRects = options.hasRects ?? true;
  const style = createFakeStyle();
  const normalizedTag = tagName.toUpperCase();
  const defaultTabIndex =
    normalizedTag === "BUTTON" ||
    normalizedTag === "A" ||
    normalizedTag === "INPUT" ||
    normalizedTag === "SELECT" ||
    normalizedTag === "TEXTAREA"
      ? 0
      : -1;

  const element: FakeElement = {
    nodeType: 1,
    tagName: normalizedTag,
    tabIndex:
      options.tabIndex ??
      (attrs.has("tabindex")
        ? Number.parseInt(attrs.get("tabindex") ?? "-1", 10)
        : defaultTabIndex),
    isConnected: options.isConnected ?? true,
    parentElement: null,
    children: [],
    ownerDocument: doc,
    style,
    focusCalls: 0,
    getAttribute(name) {
      return attrs.get(name.toLowerCase()) ?? null;
    },
    setAttribute(name, value) {
      attrs.set(name.toLowerCase(), value);
    },
    removeAttribute(name) {
      attrs.delete(name.toLowerCase());
    },
    hasAttribute(name) {
      return attrs.has(name.toLowerCase());
    },
    contains(target) {
      if (target === element) {
        return true;
      }
      return element.children.some((child) => child.contains(target));
    },
    closest(selector) {
      const parts = selector.split(",");
      let current: FakeElement | null = element;
      while (current) {
        if (
          parts.some((part) =>
            matchesSimpleSelector(current as FakeElement, part),
          )
        ) {
          return current;
        }
        current = current.parentElement;
      }
      return null;
    },
    matches(selector) {
      return matchesSimpleSelector(element, selector);
    },
    querySelectorAll() {
      const result: FakeElement[] = [];
      for (const child of element.children) {
        const subtree: FakeElement[] = [];
        collectPreOrder(child, subtree);
        for (const node of subtree) {
          if (isCandidateInSelector(node)) {
            result.push(node);
          }
        }
      }
      return result;
    },
    getClientRects() {
      return hasRects ? [{ width: 100, height: 40 }] : [];
    },
    compareDocumentPosition(other) {
      const order: FakeElement[] = [];
      collectPreOrder(doc.body, order);
      const selfIndex = order.indexOf(element);
      const otherIndex = order.indexOf(other);
      if (selfIndex === -1 || otherIndex === -1 || selfIndex === otherIndex) {
        return 0;
      }
      return otherIndex < selfIndex ? 2 : 4;
    },
    focus() {
      if (element.closest("[inert]")) {
        return;
      }
      element.focusCalls += 1;
      doc.dispatchFocusIn(element);
    },
    appendChild(...nodes) {
      for (const node of nodes) {
        node.parentElement = element;
        element.children.push(node);
      }
    },
  };

  return element;
}

function createMobileNavFixture(
  options: {
    includeFocusableChildren?: boolean;
    initialOverflow?: string;
    initialOverflowPriority?: string;
  } = {},
) {
  const {
    includeFocusableChildren = true,
    initialOverflow = "",
    initialOverflowPriority = "",
  } = options;
  const doc = createFakeDocument();
  if (initialOverflow) {
    doc.body.style.setProperty(
      "overflow",
      initialOverflow,
      initialOverflowPriority,
    );
  }

  const shell = createFakeElement(doc, "div");
  const skipLink = createFakeElement(doc, "a", { attrs: { href: "#main" } });
  const header = createFakeElement(doc, "header");
  const brandLink = createFakeElement(doc, "a", { attrs: { href: "/" } });
  const headerActions = createFakeElement(doc, "div");
  const desktopUtility = createFakeElement(doc, "a", {
    attrs: { href: "/account", "aria-hidden": "false" },
  });
  const mobileRoot = createFakeElement(doc, "div");
  const trigger = createFakeElement(doc, "button");
  const overlay = createFakeElement(doc, "div");
  const backdrop = createFakeElement(doc, "div", {
    attrs: { "aria-hidden": "true" },
  });
  const dialog = createFakeElement(doc, "div", {
    attrs: { role: "dialog", "aria-modal": "true", tabindex: "-1" },
  });
  const closeButton = createFakeElement(doc, "button");
  const firstLink = createFakeElement(doc, "a", {
    attrs: { href: "/categories/canvas-wall-art" },
  });
  const lastLink = createFakeElement(doc, "a", {
    attrs: { href: "/categories/personalized-gifts" },
  });
  const main = createFakeElement(doc, "main", { attrs: { inert: "" } });
  const footer = createFakeElement(doc, "footer");
  const script = createFakeElement(doc, "script");
  const externalBanner = createFakeElement(doc, "aside");

  if (includeFocusableChildren) {
    dialog.appendChild(closeButton, firstLink, lastLink);
  }

  overlay.appendChild(backdrop, dialog);
  mobileRoot.appendChild(trigger, overlay);
  headerActions.appendChild(desktopUtility, mobileRoot);
  header.appendChild(brandLink, headerActions);
  shell.appendChild(skipLink, header, main, footer);
  doc.body.appendChild(shell, externalBanner, script);

  return {
    doc,
    shell,
    skipLink,
    header,
    brandLink,
    desktopUtility,
    trigger,
    overlay,
    backdrop,
    dialog,
    closeButton,
    firstLink,
    lastLink,
    main,
    footer,
    script,
    externalBanner,
  };
}

function asHtmlElement(element: FakeElement): HTMLElement {
  return element as unknown as HTMLElement;
}

describe("buildCategoryLinks", () => {
  test("maps strictly to launch CATEGORY_SLUGS", () => {
    const links = buildCategoryLinks();
    expect(links.map((item) => item.href)).toEqual(
      CATEGORY_SLUGS.map((slug) => `/categories/${slug}`),
    );
  });
});

describe("StorefrontHeader and StorefrontMobileNav", () => {
  test("renders semantic header with typed links, current state, and non-link status items", () => {
    const html = renderToStaticMarkup(
      <StorefrontHeader
        announcement="Made to order in the US"
        navItems={[
          {
            label: "Canvas Wall Art",
            href: "/categories/canvas-wall-art",
            current: true,
          },
          {
            label: "Personalized Gifts",
            href: "/categories/personalized-gifts",
          },
        ]}
        utilityItems={[
          {
            kind: "status",
            label: "Cart coming soon",
            ariaLabel: "Cart is not yet available",
          },
        ]}
      />,
    );
    expect(html).toContain("Made to order in the US");
    expect(html).toContain('aria-label="Primary navigation"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('role="status"');
    expect(html).toContain("Cart coming soon");
    expect(html).toContain(
      '<span class="sr-only">Cart is not yet available</span>',
    );
    expect(html).not.toContain('aria-disabled="true"');
    expect(html).not.toContain('aria-label="Cart is not yet available"');
    expect(html).toContain('aria-label="Open navigation menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('href="/cart"');
    // Header itself must not apply backdrop-blur (containing block for fixed drawer).
    const headerTag = /<header[^>]*>/.exec(html)?.[0] ?? "";
    expect(headerTag).not.toContain("backdrop-blur");
    expect(html).toContain(
      'aria-hidden="true" class="pointer-events-none absolute inset-0 bg-[var(--sf-white)]/94 backdrop-blur-md"',
    );
    // Brand wordmark must not collapse at the lg (1024px) breakpoint.
    expect(html).toContain("lg:shrink-0");
  });

  test("configures scrollable mobile drawer panel and accessible status items", () => {
    const mobileNavSource = readFileSync(
      join(
        process.cwd(),
        "src",
        "features",
        "storefront",
        "storefront-mobile-nav.tsx",
      ),
      "utf8",
    );
    const componentSource = mobileNavSource.slice(
      mobileNavSource.indexOf("export function StorefrontMobileNav"),
    );
    expect(componentSource).toContain("overflow-y-auto overscroll-contain");
    expect(componentSource).toContain('role="status"');
    expect(componentSource).not.toContain('aria-disabled="true"');
  });

  test("omits mobile menu trigger when no nav or utility items are supplied", () => {
    const html = renderToStaticMarkup(
      <StorefrontMobileNav
        brandLabel="Make the Memento"
        navItems={[]}
        utilityItems={[]}
      />,
    );
    expect(html).toBe("");
  });
});

describe("StorefrontMobileNav modal focus management", () => {
  test("wraps Tab from last focusable element, dialog container, and outside elements to first", () => {
    const fixture = createMobileNavFixture();
    const cleanup = activateMobileNavModal({
      overlay: asHtmlElement(fixture.overlay),
      dialog: asHtmlElement(fixture.dialog),
      initialFocus: asHtmlElement(fixture.closeButton),
      onClose: vi.fn(),
    });

    expect(fixture.doc.activeElement).toBe(fixture.closeButton);

    // Middle element Tab is not intercepted.
    fixture.doc.activeElement = fixture.firstLink;
    const middleResult = fixture.doc.dispatchKeyDown("Tab");
    expect(middleResult.defaultPrevented).toBe(false);

    // Last element Tab wraps to first.
    fixture.doc.activeElement = fixture.lastLink;
    const lastResult = fixture.doc.dispatchKeyDown("Tab");
    expect(lastResult.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.closeButton);

    // Dialog container Tab moves to first.
    fixture.doc.activeElement = fixture.dialog;
    const dialogResult = fixture.doc.dispatchKeyDown("Tab");
    expect(dialogResult.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.closeButton);

    // Outside activeElement Tab pulls back to first.
    fixture.doc.activeElement = fixture.brandLink;
    const outsideResult = fixture.doc.dispatchKeyDown("Tab");
    expect(outsideResult.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.closeButton);

    cleanup();
  });

  test("wraps Shift+Tab from first focusable element, dialog container, and outside elements to last", () => {
    const fixture = createMobileNavFixture();
    const cleanup = activateMobileNavModal({
      overlay: asHtmlElement(fixture.overlay),
      dialog: asHtmlElement(fixture.dialog),
      initialFocus: asHtmlElement(fixture.closeButton),
      onClose: vi.fn(),
    });

    // Middle element Shift+Tab is not intercepted.
    fixture.doc.activeElement = fixture.firstLink;
    const middleResult = fixture.doc.dispatchKeyDown("Tab", { shiftKey: true });
    expect(middleResult.defaultPrevented).toBe(false);

    // First element Shift+Tab wraps to last.
    fixture.doc.activeElement = fixture.closeButton;
    const firstResult = fixture.doc.dispatchKeyDown("Tab", { shiftKey: true });
    expect(firstResult.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.lastLink);

    // Dialog container Shift+Tab moves to last.
    fixture.doc.activeElement = fixture.dialog;
    const dialogResult = fixture.doc.dispatchKeyDown("Tab", { shiftKey: true });
    expect(dialogResult.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.lastLink);

    // Outside activeElement Shift+Tab pulls back to last.
    fixture.doc.activeElement = fixture.footer;
    const outsideResult = fixture.doc.dispatchKeyDown("Tab", {
      shiftKey: true,
    });
    expect(outsideResult.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.lastLink);

    cleanup();
  });

  test("wraps Tab and Shift+Tab around non-tabbable elements at dialog boundaries", () => {
    const fixture = createMobileNavFixture();
    const leadingHeading = createFakeElement(fixture.doc, "h2", {
      attrs: { tabindex: "-1" },
    });
    const trailingNote = createFakeElement(fixture.doc, "p", {
      attrs: { tabindex: "-1" },
    });
    fixture.dialog.children.unshift(leadingHeading);
    leadingHeading.parentElement = fixture.dialog;
    fixture.dialog.appendChild(trailingNote);

    const cleanup = activateMobileNavModal({
      overlay: asHtmlElement(fixture.overlay),
      dialog: asHtmlElement(fixture.dialog),
      initialFocus: asHtmlElement(fixture.closeButton),
      onClose: vi.fn(),
    });

    fixture.doc.activeElement = leadingHeading;
    const shiftTabBeforeFirst = fixture.doc.dispatchKeyDown("Tab", {
      shiftKey: true,
    });
    expect(shiftTabBeforeFirst.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.lastLink);

    fixture.doc.activeElement = trailingNote;
    const tabAfterLast = fixture.doc.dispatchKeyDown("Tab");
    expect(tabAfterLast.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.closeButton);

    cleanup();
  });

  test("keeps focus trapped on the dialog container when no focusable elements exist", () => {
    const fixture = createMobileNavFixture({ includeFocusableChildren: false });
    const cleanup = activateMobileNavModal({
      overlay: asHtmlElement(fixture.overlay),
      dialog: asHtmlElement(fixture.dialog),
      onClose: vi.fn(),
    });

    expect(fixture.doc.activeElement).toBe(fixture.dialog);

    const tabResult = fixture.doc.dispatchKeyDown("Tab");
    expect(tabResult.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.dialog);

    const shiftTabResult = fixture.doc.dispatchKeyDown("Tab", {
      shiftKey: true,
    });
    expect(shiftTabResult.defaultPrevented).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.dialog);

    // Focus moving outside pulls focus back to the dialog container.
    fixture.doc.dispatchFocusIn(fixture.brandLink);
    expect(fixture.doc.activeElement).toBe(fixture.dialog);

    cleanup();
  });

  test("reclaims focus when focusin moves outside the dialog", () => {
    const fixture = createMobileNavFixture();
    const cleanup = activateMobileNavModal({
      overlay: asHtmlElement(fixture.overlay),
      dialog: asHtmlElement(fixture.dialog),
      initialFocus: asHtmlElement(fixture.closeButton),
      onClose: vi.fn(),
    });

    fixture.doc.dispatchFocusIn(fixture.lastLink);
    expect(fixture.doc.activeElement).toBe(fixture.lastLink);

    fixture.doc.dispatchFocusIn(fixture.brandLink);
    expect(fixture.doc.activeElement).toBe(fixture.closeButton);

    fixture.doc.dispatchFocusIn(null);
    expect(fixture.doc.activeElement).toBe(fixture.closeButton);

    cleanup();
  });

  test("closes on Escape and respects defaultPrevented", () => {
    const fixture = createMobileNavFixture();
    const onClose = vi.fn();
    const cleanup = activateMobileNavModal({
      overlay: asHtmlElement(fixture.overlay),
      dialog: asHtmlElement(fixture.dialog),
      initialFocus: asHtmlElement(fixture.closeButton),
      onClose,
    });

    const prevented = fixture.doc.dispatchKeyDown("Escape", {
      defaultPrevented: true,
    });
    expect(prevented.stopPropagationCalled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    const result = fixture.doc.dispatchKeyDown("Escape");
    expect(result.defaultPrevented).toBe(true);
    expect(result.stopPropagationCalled).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    cleanup();

    // Listeners are detached after cleanup.
    fixture.doc.dispatchKeyDown("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("restores focus to the trigger after cleanup removes background inert state", () => {
    const fixture = createMobileNavFixture();
    fixture.trigger.focus();
    expect(fixture.doc.activeElement).toBe(fixture.trigger);

    const cleanup = activateMobileNavModal({
      overlay: asHtmlElement(fixture.overlay),
      dialog: asHtmlElement(fixture.dialog),
      initialFocus: asHtmlElement(fixture.closeButton),
      onClose: vi.fn(),
    });

    expect(fixture.doc.activeElement).toBe(fixture.closeButton);
    // While open, trigger is inert so it cannot receive focus.
    fixture.trigger.focus();
    expect(fixture.doc.activeElement).toBe(fixture.closeButton);

    cleanup();

    expect(restoreFocusToTrigger(fixture.trigger)).toBe(true);
    expect(fixture.doc.activeElement).toBe(fixture.trigger);

    const disconnected = createFakeElement(fixture.doc, "button", {
      isConnected: false,
    });
    expect(restoreFocusToTrigger(disconnected)).toBe(false);
    expect(restoreFocusToTrigger(null)).toBe(false);
  });

  test("prevents background interaction with inert and aria-hidden and restores exact prior state", () => {
    const fixture = createMobileNavFixture();
    const cleanup = activateMobileNavModal({
      overlay: asHtmlElement(fixture.overlay),
      dialog: asHtmlElement(fixture.dialog),
      initialFocus: asHtmlElement(fixture.closeButton),
      onClose: vi.fn(),
    });

    for (const bgElement of [
      fixture.trigger,
      fixture.desktopUtility,
      fixture.brandLink,
      fixture.skipLink,
      fixture.main,
      fixture.footer,
      fixture.externalBanner,
    ]) {
      expect(bgElement.hasAttribute("inert")).toBe(true);
      expect(bgElement.getAttribute("aria-hidden")).toBe("true");
    }

    // Non-interactive tags and the active overlay/dialog stay untouched.
    expect(fixture.script.hasAttribute("inert")).toBe(false);
    expect(fixture.overlay.hasAttribute("inert")).toBe(false);
    expect(fixture.dialog.hasAttribute("inert")).toBe(false);
    expect(fixture.backdrop.hasAttribute("inert")).toBe(false);

    cleanup();
    // Cleanup is idempotent.
    cleanup();

    for (const bgElement of [
      fixture.trigger,
      fixture.brandLink,
      fixture.skipLink,
      fixture.footer,
      fixture.externalBanner,
    ]) {
      expect(bgElement.hasAttribute("inert")).toBe(false);
      expect(bgElement.getAttribute("aria-hidden")).toBeNull();
    }

    // Pre-existing attributes are restored verbatim.
    expect(fixture.main.hasAttribute("inert")).toBe(true);
    expect(fixture.main.getAttribute("aria-hidden")).toBeNull();
    expect(fixture.desktopUtility.hasAttribute("inert")).toBe(false);
    expect(fixture.desktopUtility.getAttribute("aria-hidden")).toBe("false");
  });

  test("locks body scroll while open and restores previous overflow on cleanup", () => {
    const emptyOverflowFixture = createMobileNavFixture();
    const cleanupEmpty = activateMobileNavModal({
      overlay: asHtmlElement(emptyOverflowFixture.overlay),
      dialog: asHtmlElement(emptyOverflowFixture.dialog),
      initialFocus: asHtmlElement(emptyOverflowFixture.closeButton),
      onClose: vi.fn(),
    });
    expect(emptyOverflowFixture.doc.body.style.overflow).toBe("hidden");
    cleanupEmpty();
    expect(emptyOverflowFixture.doc.body.style.overflow).toBe("");

    const customOverflowFixture = createMobileNavFixture({
      initialOverflow: "clip",
      initialOverflowPriority: "important",
    });
    const cleanupCustom = activateMobileNavModal({
      overlay: asHtmlElement(customOverflowFixture.overlay),
      dialog: asHtmlElement(customOverflowFixture.dialog),
      initialFocus: asHtmlElement(customOverflowFixture.closeButton),
      onClose: vi.fn(),
    });
    expect(customOverflowFixture.doc.body.style.overflow).toBe("hidden");
    cleanupCustom();
    expect(customOverflowFixture.doc.body.style.overflow).toBe("clip");
    expect(
      customOverflowFixture.doc.body.style.getPropertyPriority("overflow"),
    ).toBe("important");
  });

  test("filters out hidden, disabled, negative-tabindex, inert, and invisible descendants", () => {
    const doc = createFakeDocument();
    const dialog = createFakeElement(doc, "div");
    const visibleButton = createFakeElement(doc, "button");
    const disabledButton = createFakeElement(doc, "button", {
      attrs: { disabled: "" },
    });
    const hiddenLink = createFakeElement(doc, "a", {
      attrs: { href: "/hidden", hidden: "" },
    });
    const ariaHiddenLink = createFakeElement(doc, "a", {
      attrs: { href: "/sr-hidden", "aria-hidden": "true" },
    });
    const ariaDisabledLink = createFakeElement(doc, "a", {
      attrs: { href: "/disabled", "aria-disabled": "true" },
    });
    const negativeTabLink = createFakeElement(doc, "a", {
      attrs: { href: "/skip", tabindex: "-1" },
    });
    const inertWrapper = createFakeElement(doc, "div", {
      attrs: { inert: "" },
    });
    const inertChildButton = createFakeElement(doc, "button");
    inertWrapper.appendChild(inertChildButton);
    const zeroRectButton = createFakeElement(doc, "button", {
      hasRects: false,
    });
    const displayNoneButton = createFakeElement(doc, "button");
    displayNoneButton.style.display = "none";
    const visibilityHiddenButton = createFakeElement(doc, "button");
    visibilityHiddenButton.style.visibility = "hidden";
    const hiddenInput = createFakeElement(doc, "input", {
      attrs: { type: "hidden" },
    });

    dialog.appendChild(
      visibleButton,
      disabledButton,
      hiddenLink,
      ariaHiddenLink,
      ariaDisabledLink,
      negativeTabLink,
      inertWrapper,
      zeroRectButton,
      displayNoneButton,
      visibilityHiddenButton,
      hiddenInput,
    );

    expect(getFocusableElements(asHtmlElement(dialog))).toEqual([
      visibleButton,
    ]);
  });
});

describe("StorefrontFooter", () => {
  test("renders semantic groups and legal links without invented forms", () => {
    const html = renderToStaticMarkup(
      <StorefrontFooter
        groups={[{ heading: "Collections", links: buildCategoryLinks() }]}
        legalLinks={[
          { label: "Privacy", href: "/privacy" },
          { label: "Terms", href: "/terms" },
        ]}
      />,
    );
    expect(html.startsWith("<footer")).toBe(true);
    expect(html).toContain('aria-label="Collections"');
    expect(html).toContain('aria-label="Legal links"');
    expect(html).toContain('href="/categories/canvas-wall-art"');
    expect(html).toContain('href="/privacy"');
    expect(html).not.toContain("<form");
  });
});

describe("StorefrontShell", () => {
  test("wraps content in .storefront-shell with skip link to main landmark", () => {
    const html = renderToStaticMarkup(
      <StorefrontShell
        header={<StorefrontHeader />}
        footer={<StorefrontFooter />}
      >
        <p>Content</p>
      </StorefrontShell>,
    );
    expect(html).toContain("storefront-shell");
    expect(html).toContain('href="#storefront-main"');
    expect(html).toContain('<main id="storefront-main"');
    expect(html).toContain("Skip to content");
  });
});
