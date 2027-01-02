import Image from "next/image";
import Link from "next/link";

import type { PublicProductSummary } from "@/server/validators/catalog";

import { formatUsdCents } from "./format-price";

export type ProductCardAspect = "portrait" | "square" | "tall";

const ASPECT_CLASSES: Record<ProductCardAspect, string> = {
  portrait: "aspect-[4/5]",
  square: "aspect-square",
  tall: "aspect-[3/4]",
};

function CardPlaceholder({ label }: { label: string }) {
  const initial = label.trim().slice(0, 1).toUpperCase() || "M";
  return (
    <div
      aria-hidden="true"
      className="flex h-full w-full flex-col items-center justify-center bg-[linear-gradient(145deg,var(--sf-surface-warm),var(--sf-surface-cream))] px-6 text-center"
    >
      <span className="sf-font-display text-5xl leading-none text-[var(--sf-chocolate)]/45">
        {initial}
      </span>
      <span className="mt-3 text-[0.6875rem] font-semibold uppercase tracking-[0.2em] text-[var(--sf-ink-muted)]">
        Preview coming soon
      </span>
    </div>
  );
}

export function ProductCard({
  product,
  href,
  eyebrow,
  aspect = "portrait",
  actionLabel,
  sizes = "(min-width: 1280px) 24vw, (min-width: 768px) 33vw, (min-width: 480px) 50vw, 100vw",
  className = "",
}: {
  product: PublicProductSummary;
  href?: string;
  eyebrow?: string;
  aspect?: ProductCardAspect;
  actionLabel?: string;
  sizes?: string;
  className?: string;
}) {
  const targetHref = href ?? `/products/${product.slug}`;
  const isQuote = product.purchaseMode === "quote";
  const hasCompareAt =
    !isQuote &&
    product.fromCompareAtUsdCents !== undefined &&
    product.fromDiscountPercent !== undefined;
  const resolvedAction =
    actionLabel ?? (isQuote ? "Request a quote" : "Explore piece");

  return (
    <article
      className={[
        "sf-card-lift group relative flex h-full min-w-0 flex-col rounded-[var(--sf-radius-panel)] border border-[var(--sf-rule)] bg-[var(--sf-white)] p-3 sm:p-3.5",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Link
        href={targetHref}
        className="flex h-full min-w-0 flex-col focus-visible:outline-offset-4"
      >
        <div
          className={`relative w-full overflow-hidden rounded-[var(--sf-radius-soft)] bg-[var(--sf-surface-warm)] ${ASPECT_CLASSES[aspect]}`}
        >
          {product.imageUrl ? (
            <Image
              src={product.imageUrl}
              alt=""
              fill
              sizes={sizes}
              className="sf-image-zoom object-cover"
            />
          ) : (
            <CardPlaceholder label={product.name} />
          )}

          {hasCompareAt &&
          product.fromDiscountPercent !== undefined &&
          product.fromDiscountPercent > 0 ? (
            <span className="absolute start-3 top-3 rounded-[var(--sf-radius-pill)] bg-[var(--sf-chocolate)] px-2.5 py-1 text-[0.6875rem] font-semibold tracking-[0.06em] text-[var(--sf-white)]">
              Save {product.fromDiscountPercent}%
            </span>
          ) : null}

          {isQuote ? (
            <span className="absolute start-3 top-3 rounded-[var(--sf-radius-pill)] border border-[var(--sf-rule-strong)] bg-[var(--sf-white)]/92 px-2.5 py-1 text-[0.6875rem] font-semibold uppercase tracking-[0.12em] text-[var(--sf-ink)]">
              Custom Quote
            </span>
          ) : null}
        </div>

        <div className="flex flex-1 flex-col px-1 pb-1 pt-4">
          {eyebrow ? <p className="sf-eyebrow mb-1.5">{eyebrow}</p> : null}

          <h3 className="sf-heading-card min-w-0 text-[var(--sf-ink)]">
            <span className="sf-link-underline">{product.name}</span>
          </h3>

          <div className="mt-auto flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 pt-3.5">
            {isQuote ? (
              <p className="text-sm font-medium text-[var(--sf-ink-soft)]">
                Made to order
              </p>
            ) : (
              <div className="flex flex-wrap items-baseline gap-2">
                {product.fromPriceUsdCents !== null ? (
                  <p className="text-sm font-semibold text-[var(--sf-ink)]">
                    <span className="font-normal text-[var(--sf-ink-muted)]">
                      From{" "}
                    </span>
                    {formatUsdCents(
                      product.fromPriceUsdCents,
                      product.currency,
                    )}
                  </p>
                ) : null}
                {hasCompareAt && product.fromCompareAtUsdCents !== undefined ? (
                  <p className="text-xs text-[var(--sf-ink-muted)] line-through">
                    <span className="sr-only">Original price </span>
                    {formatUsdCents(
                      product.fromCompareAtUsdCents,
                      product.currency,
                    )}
                  </p>
                ) : null}
              </div>
            )}

            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--sf-chocolate)]">
              <span>{resolvedAction}</span>
              <span aria-hidden="true" className="sf-arrow-shift">
                →
              </span>
            </span>
          </div>
        </div>
      </Link>
    </article>
  );
}
