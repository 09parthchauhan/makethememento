"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { IconButton } from "./icon-button";
import type {
  StorefrontNavItem,
  StorefrontUtilityItem,
} from "./storefront-types";

const FOCUSABLE_SELECTOR = [
  'a[href]:not([aria-disabled="true"]):not([tabindex="-1"])',
  'area[href]:not([aria-disabled="true"]):not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'summary:not([tabindex="-1"])',
  'iframe:not([tabindex="-1"])',
  '[contenteditable]:not([contenteditable="false"]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

const NON_INTERACTIVE_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE"]);
const DOCUMENT_POSITION_PRECEDING = 2;
const DOCUMENT_POSITION_FOLLOWING = 4;

type BackgroundSnapshot = {
  element: Element;
  hadInert: boolean;
  previousAriaHidden: string | null;
};

function isNodeLike(value: EventTarget | null): value is Node {
  return value !== null && "nodeType" in value;
}

function isElementFocusable(element: HTMLElement): boolean {
  if (
    element.hasAttribute("hidden") ||
    element.hasAttribute("disabled") ||
    element.hasAttribute("inert") ||
    element.getAttribute("aria-hidden") === "true" ||
    element.getAttribute("aria-disabled") === "true"
  ) {
    return false;
  }

  if (typeof element.tabIndex === "number" && element.tabIndex < 0) {
    return false;
  }

  if (typeof element.matches === "function") {
    try {
      if (element.matches(":disabled")) {
        return false;
      }
    } catch {
      // Ignore selector errors in non-browser DOM implementations.
    }
  }

  if (
    typeof element.closest === "function" &&
    element.closest('[inert], [hidden], [aria-hidden="true"]') !== null
  ) {
    return false;
  }

  if (element.getClientRects().length === 0) {
    return false;
  }

  const view = element.ownerDocument?.defaultView;
  if (view && typeof view.getComputedStyle === "function") {
    const style = view.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
  }

  return true;
}

/** Return visible, tabbable elements inside the given container in DOM order. */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates =
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  return Array.from(candidates).filter(isElementFocusable);
}

/** Focus the preferred element if tabbable, otherwise the first tabbable child or the dialog itself. */
export function focusDialogEntry(
  dialog: HTMLElement,
  preferred?: HTMLElement | null,
): HTMLElement {
  const focusable = getFocusableElements(dialog);
  const target =
    preferred && focusable.includes(preferred)
      ? preferred
      : (focusable[0] ?? dialog);
  target.focus();
  return target;
}

/**
 * Trap Tab / Shift+Tab navigation inside the dialog element.
 * Returns true when the key event was handled and default behavior was prevented.
 */
export function handleDialogTabKey(
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "preventDefault">,
  dialog: HTMLElement,
  activeElement: Element | null,
): boolean {
  if (event.key !== "Tab") {
    return false;
  }

  const focusable = getFocusableElements(dialog);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];

  if (!first || !last) {
    event.preventDefault();
    dialog.focus();
    return true;
  }

  const isInsideDialog =
    activeElement !== null && dialog.contains(activeElement);

  if (!isInsideDialog || activeElement === dialog) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return true;
  }

  if (event.shiftKey && activeElement === first) {
    event.preventDefault();
    last.focus();
    return true;
  }

  if (!event.shiftKey && activeElement === last) {
    event.preventDefault();
    first.focus();
    return true;
  }

  if (
    !focusable.some((element) => element === activeElement) &&
    typeof activeElement.compareDocumentPosition === "function"
  ) {
    if (event.shiftKey) {
      const hasPreceding = focusable.some(
        (element) =>
          (activeElement.compareDocumentPosition(element) &
            DOCUMENT_POSITION_PRECEDING) !==
          0,
      );
      if (!hasPreceding) {
        event.preventDefault();
        last.focus();
        return true;
      }
    } else {
      const hasFollowing = focusable.some(
        (element) =>
          (activeElement.compareDocumentPosition(element) &
            DOCUMENT_POSITION_FOLLOWING) !==
          0,
      );
      if (!hasFollowing) {
        event.preventDefault();
        first.focus();
        return true;
      }
    }
  }

  return false;
}

/**
 * Mark sibling subtrees outside the modal overlay as inert and aria-hidden
 * so background content cannot receive keyboard focus, pointer input, or screen reader focus.
 */
export function setBackgroundInert(overlay: HTMLElement): () => void {
  const body = overlay.ownerDocument?.body ?? null;
  const snapshots: BackgroundSnapshot[] = [];
  let current: HTMLElement | null = overlay;

  while (current && current !== body) {
    const parent: HTMLElement | null = current.parentElement;
    if (!parent) {
      break;
    }

    for (const sibling of Array.from(parent.children)) {
      if (sibling === current || NON_INTERACTIVE_TAGS.has(sibling.tagName)) {
        continue;
      }

      const hadInert = sibling.hasAttribute("inert");
      const previousAriaHidden = sibling.getAttribute("aria-hidden");
      snapshots.push({ element: sibling, hadInert, previousAriaHidden });

      if (!hadInert) {
        sibling.setAttribute("inert", "");
      }
      sibling.setAttribute("aria-hidden", "true");
    }

    current = parent;
  }

  let restored = false;
  return () => {
    if (restored) {
      return;
    }
    restored = true;

    for (let index = snapshots.length - 1; index >= 0; index -= 1) {
      const snapshot = snapshots[index];
      if (!snapshot) {
        continue;
      }
      if (!snapshot.hadInert) {
        snapshot.element.removeAttribute("inert");
      }
      if (snapshot.previousAriaHidden === null) {
        snapshot.element.removeAttribute("aria-hidden");
      } else {
        snapshot.element.setAttribute(
          "aria-hidden",
          snapshot.previousAriaHidden,
        );
      }
    }
  };
}

/** Lock body scrolling and return an idempotent cleanup that restores the prior value. */
export function lockBodyScroll(doc: Document): () => void {
  const style = doc.body.style;
  const previousOverflow = style.overflow;
  const previousPriority =
    typeof style.getPropertyPriority === "function"
      ? style.getPropertyPriority("overflow")
      : "";

  style.overflow = "hidden";

  let restored = false;
  return () => {
    if (restored) {
      return;
    }
    restored = true;

    if (previousOverflow === "") {
      if (typeof style.removeProperty === "function") {
        style.removeProperty("overflow");
      } else {
        style.overflow = "";
      }
    } else if (typeof style.setProperty === "function") {
      style.setProperty("overflow", previousOverflow, previousPriority);
    } else {
      style.overflow = previousOverflow;
    }
  };
}

/** Restore focus to the trigger button when it is still connected to the document. */
export function restoreFocusToTrigger(
  trigger: { focus: () => void; isConnected?: boolean } | null,
): boolean {
  if (!trigger || trigger.isConnected === false) {
    return false;
  }
  trigger.focus();
  return true;
}

/**
 * Activate modal dialog behavior: isolate background content, lock body scroll,
 * move initial focus inside, trap Tab/Shift+Tab, reclaim stray focusin events,
 * and close on Escape. Returns an idempotent teardown function.
 */
export function activateMobileNavModal({
  overlay,
  dialog,
  initialFocus,
  onClose,
}: {
  overlay: HTMLElement;
  dialog: HTMLElement;
  initialFocus?: HTMLElement | null;
  onClose: () => void;
}): () => void {
  const doc = dialog.ownerDocument;
  const restoreBackground = setBackgroundInert(overlay);
  const restoreScroll = lockBodyScroll(doc);

  focusDialogEntry(dialog, initialFocus);

  function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }

    handleDialogTabKey(event, dialog, doc.activeElement);
  }

  function onFocusIn(event: FocusEvent) {
    if (isNodeLike(event.target) && dialog.contains(event.target)) {
      return;
    }
    focusDialogEntry(dialog);
  }

  doc.addEventListener("keydown", onKeyDown);
  doc.addEventListener("focusin", onFocusIn);

  let cleanedUp = false;
  return () => {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;

    doc.removeEventListener("keydown", onKeyDown);
    doc.removeEventListener("focusin", onFocusIn);
    restoreBackground();
    restoreScroll();
  };
}

function MenuIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      className="h-5 w-5"
    >
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h11" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      className="h-5 w-5"
    >
      <path d="M6 6l12 12" />
      <path d="M18 6l-12 12" />
    </svg>
  );
}

export function StorefrontMobileNav({
  brandLabel,
  navItems,
  utilityItems,
}: {
  brandLabel: string;
  navItems: StorefrontNavItem[];
  utilityItems: StorefrontUtilityItem[];
}) {
  const [open, setOpen] = useState(false);
  const drawerId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);
  const hasItems = navItems.length > 0 || utilityItems.length > 0;
  const isOpen = open && hasItems;

  useEffect(() => {
    if (!isOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        restoreFocusToTrigger(triggerRef.current);
      }
      return;
    }

    const overlay = overlayRef.current;
    const dialog = dialogRef.current;
    if (!overlay || !dialog) {
      return;
    }

    wasOpenRef.current = true;

    return activateMobileNavModal({
      overlay,
      dialog,
      initialFocus: closeButtonRef.current,
      onClose: () => setOpen(false),
    });
  }, [isOpen]);

  if (!hasItems) {
    return null;
  }

  return (
    <div className="lg:hidden">
      <IconButton
        ref={triggerRef}
        label={open ? "Close navigation menu" : "Open navigation menu"}
        variant="surface"
        size="md"
        aria-expanded={open}
        aria-controls={drawerId}
        aria-haspopup="dialog"
        onClick={() => setOpen((current) => !current)}
      >
        {open ? <CloseIcon /> : <MenuIcon />}
      </IconButton>

      {open ? (
        <div ref={overlayRef} className="fixed inset-0 z-50 flex justify-end">
          <div
            aria-hidden="true"
            onClick={() => setOpen(false)}
            className="sf-drawer-backdrop fixed inset-0 bg-[var(--sf-ink)]/40 backdrop-blur-[2px]"
          />

          <div
            ref={dialogRef}
            id={drawerId}
            role="dialog"
            aria-modal="true"
            aria-label={`${brandLabel} navigation menu`}
            tabIndex={-1}
            className="sf-drawer-panel relative z-10 flex h-full w-full max-w-xs flex-col overflow-y-auto overscroll-contain bg-[var(--sf-white)] p-5 sm:max-w-sm sm:p-6"
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--sf-rule)] pb-4">
              <span className="sf-font-display text-xl tracking-[-0.025em] text-[var(--sf-chocolate)]">
                {brandLabel}
              </span>
              <IconButton
                ref={closeButtonRef}
                label="Close navigation menu"
                variant="ghost"
                size="md"
                onClick={() => setOpen(false)}
              >
                <CloseIcon />
              </IconButton>
            </div>

            {navItems.length > 0 ? (
              <nav aria-label="Mobile navigation" className="mt-6 flex-1">
                <ul className="space-y-1">
                  {navItems.map((item) => (
                    <li key={`${item.href}-${item.label}`}>
                      <Link
                        href={item.href}
                        aria-current={item.current ? "page" : undefined}
                        onClick={() => setOpen(false)}
                        className={[
                          "flex min-h-12 items-center justify-between rounded-[var(--sf-radius-soft)] px-3 py-2 text-lg sf-font-display transition-colors",
                          item.current
                            ? "bg-[var(--sf-surface-cream)] text-[var(--sf-chocolate)]"
                            : "text-[var(--sf-ink)] hover:bg-[var(--sf-surface-warm)] hover:text-[var(--sf-chocolate)]",
                        ].join(" ")}
                      >
                        <span>{item.label}</span>
                        <span aria-hidden="true" className="text-sm">
                          →
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}

            {utilityItems.length > 0 ? (
              <div className="mt-auto border-t border-[var(--sf-rule)] pt-5">
                <ul className="space-y-2">
                  {utilityItems.map((item) =>
                    item.kind === "link" ? (
                      <li key={`${item.href}-${item.label}`}>
                        <Link
                          href={item.href}
                          aria-label={item.ariaLabel}
                          aria-current={item.current ? "page" : undefined}
                          onClick={() => setOpen(false)}
                          className="flex min-h-11 items-center rounded-[var(--sf-radius-soft)] border border-[var(--sf-rule-strong)] px-4 text-sm font-semibold text-[var(--sf-ink)] hover:border-[var(--sf-chocolate)] hover:text-[var(--sf-chocolate)]"
                        >
                          {item.label}
                        </Link>
                      </li>
                    ) : (
                      <li key={item.label}>
                        <span
                          role="status"
                          className="flex min-h-11 items-center rounded-[var(--sf-radius-soft)] border border-dashed border-[var(--sf-rule-strong)] px-4 text-xs font-medium uppercase tracking-[0.12em] text-[var(--sf-ink-muted)]"
                        >
                          {item.ariaLabel ? (
                            <>
                              <span aria-hidden="true">{item.label}</span>
                              <span className="sr-only">{item.ariaLabel}</span>
                            </>
                          ) : (
                            item.label
                          )}
                        </span>
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
