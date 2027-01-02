"use client";

import { useState } from "react";
import Link from "next/link";

import type { PublicProductDetail } from "@/server/validators/catalog";

import {
  formatDimensions,
  formatUsdCents,
  getTemplatesForSize,
  hasCompareAtPricing,
  resolveSelectedSize,
} from "./product-detail-helpers";
import { ProductImageGallery } from "./product-image-gallery";
import { ProductSizeSelector } from "./product-size-selector";
import { ProductTemplatePreview } from "./product-template-preview";

export function ProductDetailPage({
  product,
  initialSizeId,
}: {
  product: PublicProductDetail;
  initialSizeId?: string | null;
}) {
  const initialSize = resolveSelectedSize(product.sizes, initialSizeId);
  const [selectedSizeId, setSelectedSizeId] = useState<string | undefined>(
    initialSize?.id,
  );
  const selectedSize = resolveSelectedSize(product.sizes, selectedSizeId);
  const matchingTemplates = getTemplatesForSize(
    product.templates,
    selectedSize?.id,
  );
  const isQuote = product.purchaseMode === "quote";

  return (
    <div className="storefront-pdp-shell min-h-screen overflow-x-clip bg-brand-white text-brand-chocolate">
      <main className="mx-auto max-w-page px-shell pb-20 pt-8 sm:pt-12 lg:pb-24">
        <nav
          aria-label="Breadcrumb"
          className="mb-8 text-sm text-brand-chocolate/70"
        >
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link
                href="/"
                className="underline-offset-4 transition-colors hover:text-brand-chocolate hover:underline"
              >
                Home
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li>{product.category.name}</li>
            <li aria-hidden="true">/</li>
            <li
              aria-current="page"
              className="break-words font-medium text-brand-chocolate"
            >
              {product.name}
            </li>
          </ol>
        </nav>

        <section
          aria-labelledby="product-title"
          className="grid gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-start lg:gap-14"
        >
          <ProductImageGallery
            images={product.images}
            productName={product.name}
          />

          <div className="min-w-0 space-y-6 lg:sticky lg:top-8">
            <header className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/70">
                  {product.category.name}
                </span>
                <span aria-hidden="true" className="text-brand-camel">
                  ·
                </span>
                <span className="rounded-soft border border-brand-camel/60 bg-brand-papaya/45 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-brand-chocolate">
                  {isQuote ? "Custom quote" : "Made to order"}
                </span>
              </div>

              <h1
                id="product-title"
                className="break-words font-display text-4xl leading-[1.02] tracking-[-0.03em] text-brand-chocolate sm:text-5xl"
              >
                {product.name}
              </h1>

              <p className="text-xs font-medium uppercase tracking-[0.12em] text-brand-chocolate/65">
                {product.productType.replaceAll(/[-_]+/g, " ")}
              </p>
            </header>

            {isQuote ? (
              <div className="border-y border-brand-camel/35 py-5">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-chocolate/65">
                  Pricing
                </p>
                <p className="mt-2 font-display text-3xl text-brand-chocolate">
                  Quoted per request
                </p>
              </div>
            ) : selectedSize ? (
              <div
                aria-live="polite"
                className="border-y border-brand-camel/35 py-5"
              >
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-chocolate/65">
                  Selected price
                </p>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
                  <span className="font-display text-3xl tabular-nums text-brand-chocolate sm:text-4xl">
                    {formatUsdCents(selectedSize.priceUsdCents)}
                  </span>
                  {hasCompareAtPricing(selectedSize) ? (
                    <>
                      <span className="text-base tabular-nums text-brand-chocolate/60 line-through">
                        {formatUsdCents(selectedSize.compareAtUsdCents)}
                      </span>
                      <span className="rounded-soft bg-brand-chocolate px-2.5 py-0.5 text-xs font-semibold text-brand-white">
                        {selectedSize.discountPercent}% off
                      </span>
                    </>
                  ) : null}
                </div>
                <p className="mt-1.5 text-xs text-brand-chocolate/70">
                  {selectedSize.currency} · {selectedSize.label} (
                  {formatDimensions(
                    selectedSize.widthIn,
                    selectedSize.heightIn,
                  )}
                  )
                </p>
              </div>
            ) : (
              <div className="border-y border-brand-camel/35 py-5">
                <p className="text-sm text-brand-chocolate/75">
                  Pricing is currently unavailable because no active sizes were
                  returned for this product.
                </p>
              </div>
            )}

            <ProductSizeSelector
              purchaseMode={product.purchaseMode}
              sizes={product.sizes}
              selectedSizeId={selectedSize?.id}
              onSelectSize={setSelectedSizeId}
            />

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled
                aria-disabled="true"
                aria-describedby="pdp-cta-note"
                className="inline-flex min-h-12 w-full cursor-not-allowed items-center justify-center rounded-soft border border-brand-chocolate/40 bg-brand-papaya/40 px-6 py-3 text-sm font-semibold text-brand-chocolate/80"
              >
                {isQuote
                  ? "Request a quote — Coming soon"
                  : "Personalize this product — Coming soon"}
              </button>
              <p
                id="pdp-cta-note"
                className="text-xs leading-5 text-brand-chocolate/70"
              >
                {isQuote
                  ? "Custom quote submissions are a future integration and are not yet enabled."
                  : "Photo upload, live preview, and cart checkout are future integrations and are not yet enabled."}
              </p>
            </div>

            {product.description.trim().length > 0 ? (
              <section
                aria-labelledby="product-description-heading"
                className="space-y-2 border-t border-brand-camel/35 pt-6"
              >
                <h2
                  id="product-description-heading"
                  className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-chocolate/75"
                >
                  About this piece
                </h2>
                <p className="whitespace-pre-line text-sm leading-7 text-brand-chocolate/85">
                  {product.description}
                </p>
              </section>
            ) : null}
          </div>
        </section>

        <div className="mt-14">
          <ProductTemplatePreview
            templates={matchingTemplates}
            selectedSizeLabel={selectedSize?.label}
          />
        </div>
      </main>
    </div>
  );
}
