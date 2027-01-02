import Link from "next/link";

import { Container } from "./container";
import type {
  StorefrontFooterGroup,
  StorefrontNavItem,
} from "./storefront-types";

export function StorefrontFooter({
  brandLabel = "Make the Memento",
  brandHref = "/",
  tagline = "Custom photo gifts made to stay on your walls and tables, not tucked away on a camera roll.",
  groups = [],
  legalLinks = [],
  note,
  copyrightText,
  className = "",
}: {
  brandLabel?: string;
  brandHref?: string;
  tagline?: string;
  groups?: StorefrontFooterGroup[];
  legalLinks?: StorefrontNavItem[];
  note?: string;
  copyrightText?: string;
  className?: string;
}) {
  return (
    <footer
      className={[
        "border-t border-[var(--sf-rule)] bg-[var(--sf-surface-warm)] text-[var(--sf-ink)]",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Container className="py-14 sm:py-16 lg:py-20">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)] lg:gap-16">
          <div className="min-w-0 max-w-md">
            <Link
              href={brandHref}
              className="sf-font-display inline-block text-3xl leading-none tracking-[-0.03em] text-[var(--sf-chocolate)] sm:text-4xl"
            >
              {brandLabel}
            </Link>
            <p className="mt-4 text-[var(--sf-text-body)] leading-relaxed text-[var(--sf-ink-soft)]">
              {tagline}
            </p>
            {note ? (
              <p className="mt-5 text-[var(--sf-text-meta)] leading-relaxed text-[var(--sf-ink-muted)]">
                {note}
              </p>
            ) : null}
          </div>

          {groups.length > 0 ? (
            <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
              {groups.map((group) => (
                <nav
                  key={group.heading}
                  aria-label={group.heading}
                  className="min-w-0"
                >
                  <h2 className="sf-eyebrow text-[var(--sf-chocolate)]">
                    {group.heading}
                  </h2>
                  <ul className="mt-4 space-y-2.5">
                    {group.links.map((link) => (
                      <li key={`${link.href}-${link.label}`}>
                        <Link
                          href={link.href}
                          className="sf-link-underline text-sm text-[var(--sf-ink-soft)] transition-colors hover:text-[var(--sf-chocolate)]"
                        >
                          {link.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </nav>
              ))}
            </div>
          ) : null}
        </div>

        <div className="mt-12 flex flex-col gap-4 border-t border-[var(--sf-rule)] pt-6 text-[var(--sf-text-meta)] text-[var(--sf-ink-muted)] sm:mt-16 sm:flex-row sm:items-center sm:justify-between">
          <p>
            {copyrightText ?? `${brandLabel}. Handcrafted personalized gifts.`}
          </p>

          {legalLinks.length > 0 ? (
            <nav aria-label="Legal links">
              <ul className="flex flex-wrap items-center gap-x-5 gap-y-2">
                {legalLinks.map((link) => (
                  <li key={`${link.href}-${link.label}`}>
                    <Link
                      href={link.href}
                      className="sf-link-underline hover:text-[var(--sf-chocolate)]"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </div>
      </Container>
    </footer>
  );
}
