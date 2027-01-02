import Link from "next/link";

import { Container } from "./container";
import { StorefrontMobileNav } from "./storefront-mobile-nav";
import type {
  StorefrontNavItem,
  StorefrontUtilityItem,
} from "./storefront-types";

export function StorefrontHeader({
  brandLabel = "Make the Memento",
  brandHref = "/",
  announcement,
  navItems = [],
  utilityItems = [],
  sticky = true,
  className = "",
}: {
  brandLabel?: string;
  brandHref?: string;
  announcement?: string;
  navItems?: StorefrontNavItem[];
  utilityItems?: StorefrontUtilityItem[];
  sticky?: boolean;
  className?: string;
}) {
  return (
    <header
      className={[
        "w-full border-b border-[var(--sf-rule)]",
        sticky ? "sticky top-0 z-40" : "relative",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Keep backdrop-filter on a sibling layer so <header> does not trap fixed drawers. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[var(--sf-white)]/94 backdrop-blur-md"
      />

      {announcement ? (
        <div className="relative bg-[var(--sf-ink)] px-[var(--sf-gutter)] py-2 text-center text-[0.6875rem] font-medium uppercase tracking-[0.16em] text-[var(--sf-papaya)]">
          {announcement}
        </div>
      ) : null}

      <Container className="relative flex min-h-[4.25rem] items-center justify-between gap-3 py-3 sm:min-h-[4.75rem]">
        <div className="flex min-w-0 items-center gap-6 lg:shrink-0">
          <Link
            href={brandHref}
            className="sf-font-display min-w-0 truncate text-[1.35rem] leading-none tracking-[-0.03em] text-[var(--sf-chocolate)] transition-colors hover:text-[var(--sf-chocolate-deep)] sm:text-[1.6rem] lg:shrink-0"
          >
            {brandLabel}
          </Link>
        </div>

        {navItems.length > 0 ? (
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-4 lg:flex xl:gap-7"
          >
            {navItems.map((item) => (
              <Link
                key={`${item.href}-${item.label}`}
                href={item.href}
                aria-current={item.current ? "page" : undefined}
                className={[
                  "sf-link-underline whitespace-nowrap text-[0.6875rem] font-semibold uppercase tracking-[0.1em] transition-colors xl:text-xs xl:tracking-[0.14em]",
                  item.current
                    ? "text-[var(--sf-chocolate)]"
                    : "text-[var(--sf-ink-soft)] hover:text-[var(--sf-chocolate)]",
                ].join(" ")}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        ) : null}

        <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
          {utilityItems.length > 0 ? (
            <div className="hidden items-center gap-2 lg:flex xl:gap-3">
              {utilityItems.map((item) =>
                item.kind === "link" ? (
                  <Link
                    key={`${item.href}-${item.label}`}
                    href={item.href}
                    aria-label={item.ariaLabel}
                    aria-current={item.current ? "page" : undefined}
                    className={[
                      "sf-link-underline whitespace-nowrap text-[0.6875rem] font-semibold uppercase tracking-[0.1em] transition-colors xl:text-xs xl:tracking-[0.14em]",
                      item.current
                        ? "text-[var(--sf-chocolate)]"
                        : "text-[var(--sf-ink)] hover:text-[var(--sf-chocolate)]",
                    ].join(" ")}
                  >
                    {item.label}
                  </Link>
                ) : (
                  <span
                    key={item.label}
                    role="status"
                    className="whitespace-nowrap rounded-[var(--sf-radius-pill)] border border-dashed border-[var(--sf-rule-strong)] px-2.5 py-1 text-[0.625rem] font-medium uppercase tracking-[0.09em] text-[var(--sf-ink-muted)] xl:px-3 xl:text-[0.6875rem] xl:tracking-[0.12em]"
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
                ),
              )}
            </div>
          ) : null}

          <StorefrontMobileNav
            brandLabel={brandLabel}
            navItems={navItems}
            utilityItems={utilityItems}
          />
        </div>
      </Container>
    </header>
  );
}
