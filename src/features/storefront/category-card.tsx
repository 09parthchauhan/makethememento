import Image from "next/image";
import Link from "next/link";

import type { PublicCategory } from "@/server/validators/catalog";

export type CategoryCardLayout = "featured" | "compact";

export function CategoryCard({
  category,
  href,
  imageUrl = null,
  imageAlt,
  index,
  productCountLabel,
  layout = "compact",
  actionLabel = "View collection",
  sizes = "(min-width: 1024px) 42vw, (min-width: 640px) 50vw, 100vw",
  className = "",
}: {
  category: Pick<PublicCategory, "slug" | "name" | "description">;
  href?: string;
  imageUrl?: string | null;
  imageAlt?: string;
  index?: string;
  productCountLabel?: string;
  layout?: CategoryCardLayout;
  actionLabel?: string;
  sizes?: string;
  className?: string;
}) {
  const targetHref = href ?? `/categories/${category.slug}`;
  const isFeatured = layout === "featured";
  const resolvedAlt = imageAlt ?? category.name;

  return (
    <article
      className={[
        "sf-card-lift group relative flex h-full min-w-0 flex-col overflow-hidden rounded-[var(--sf-radius-panel)] border border-[var(--sf-rule)] bg-[var(--sf-surface-warm)]",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Link
        href={targetHref}
        className={[
          "flex h-full min-w-0 flex-col focus-visible:outline-offset-[-3px]",
          isFeatured ? "sm:grid sm:grid-cols-[1.15fr_1fr]" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div
          className={[
            "relative w-full overflow-hidden bg-[linear-gradient(135deg,var(--sf-surface-cream),var(--sf-surface-warm))]",
            isFeatured
              ? "aspect-[4/3] sm:aspect-auto sm:min-h-[19rem]"
              : "aspect-[5/4]",
          ].join(" ")}
        >
          {imageUrl ? (
            <Image
              src={imageUrl}
              alt={resolvedAlt}
              fill
              sizes={sizes}
              className="sf-image-zoom object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex h-full w-full items-end justify-between p-5"
            >
              <span className="sf-font-display text-6xl leading-none text-[var(--sf-chocolate)]/28 sm:text-7xl">
                {index ?? category.name.trim().slice(0, 1).toUpperCase()}
              </span>
              <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.2em] text-[var(--sf-ink-muted)]">
                Collection
              </span>
            </div>
          )}
        </div>

        <div
          className={[
            "flex flex-1 flex-col justify-between p-5 sm:p-6",
            isFeatured ? "sm:p-8" : "",
          ].join(" ")}
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {index ? (
                <span className="sf-eyebrow tabular-nums">{index}</span>
              ) : (
                <span className="sf-eyebrow">Collection</span>
              )}
              {productCountLabel ? (
                <span className="text-xs font-medium text-[var(--sf-ink-muted)]">
                  {productCountLabel}
                </span>
              ) : null}
            </div>

            <h3
              className={[
                "mt-3 text-[var(--sf-ink)]",
                isFeatured ? "sf-heading-section" : "sf-heading-card",
              ].join(" ")}
            >
              <span className="sf-link-underline">{category.name}</span>
            </h3>

            {category.description ? (
              <p className="mt-3 max-w-md text-[var(--sf-text-body)] leading-relaxed text-[var(--sf-ink-soft)]">
                {category.description}
              </p>
            ) : null}
          </div>

          <div className="mt-6 flex items-center justify-between gap-3 border-t border-[var(--sf-rule)] pt-4">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--sf-chocolate)]">
              {actionLabel}
            </span>
            <span
              aria-hidden="true"
              className="sf-arrow-shift text-base leading-none text-[var(--sf-chocolate)]"
            >
              →
            </span>
          </div>
        </div>
      </Link>
    </article>
  );
}
