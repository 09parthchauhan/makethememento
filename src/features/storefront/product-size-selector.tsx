"use client";

import { useCallback, useRef, type KeyboardEvent } from "react";

import type { PublicSize, PurchaseMode } from "@/server/validators/catalog";

import {
  formatAttributeLabel,
  formatDimensions,
  formatUsdCents,
  hasCompareAtPricing,
} from "./product-detail-helpers";

export function ProductSizeSelector({
  purchaseMode,
  sizes,
  selectedSizeId,
  onSelectSize,
}: {
  purchaseMode: PurchaseMode;
  sizes: readonly PublicSize[];
  selectedSizeId: string | undefined;
  onSelectSize: (sizeId: string) => void;
}) {
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeIndex = Math.max(
    0,
    sizes.findIndex((size) => size.id === selectedSizeId),
  );

  const selectIndexAndFocus = useCallback(
    (nextIndex: number) => {
      const target = sizes[nextIndex];
      if (!target) return;
      onSelectSize(target.id);
      optionRefs.current[nextIndex]?.focus();
    },
    [sizes, onSelectSize],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (sizes.length <= 1) return;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        selectIndexAndFocus((activeIndex + 1) % sizes.length);
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        selectIndexAndFocus((activeIndex - 1 + sizes.length) % sizes.length);
      } else if (event.key === "Home") {
        event.preventDefault();
        selectIndexAndFocus(0);
      } else if (event.key === "End") {
        event.preventDefault();
        selectIndexAndFocus(sizes.length - 1);
      }
    },
    [sizes.length, activeIndex, selectIndexAndFocus],
  );

  if (purchaseMode === "quote") {
    return (
      <div className="rounded-soft border border-brand-camel/40 bg-brand-papaya/30 p-4 text-sm leading-6 text-brand-chocolate/85">
        <p className="font-semibold text-brand-chocolate">Custom quote piece</p>
        <p className="mt-1">
          This item does not use fixed sizes or list prices. Quote requests are
          based on your project specifications.
        </p>
      </div>
    );
  }

  if (sizes.length === 0) {
    return (
      <div
        role="status"
        className="rounded-soft border border-brand-camel/40 bg-brand-papaya/25 p-4 text-sm text-brand-chocolate/80"
      >
        No sizes are currently available for this product.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p
        id="size-selector-label"
        className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-chocolate/75"
      >
        Choose size &amp; options
      </p>
      <div
        role="radiogroup"
        aria-labelledby="size-selector-label"
        onKeyDown={handleKeyDown}
        className="grid gap-3 sm:grid-cols-2"
      >
        {sizes.map((size, index) => {
          const isSelected = size.id === selectedSizeId;
          const isTabbable = selectedSizeId ? isSelected : index === 0;
          const attrEntries = Object.entries(size.attributes).sort(([a], [b]) =>
            a.localeCompare(b),
          );
          const showCompareAt = hasCompareAtPricing(size);

          return (
            <button
              key={size.id}
              ref={(node) => {
                optionRefs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={isSelected}
              tabIndex={isTabbable ? 0 : -1}
              onClick={() => onSelectSize(size.id)}
              className={`flex min-h-20 w-full flex-col justify-between gap-2 rounded-soft border p-4 text-left transition-colors ${
                isSelected
                  ? "border-brand-chocolate bg-brand-papaya/45 text-brand-chocolate ring-1 ring-brand-chocolate"
                  : "border-brand-camel/50 bg-brand-white text-brand-chocolate hover:border-brand-chocolate hover:bg-brand-papaya/20"
              }`}
            >
              <div className="flex w-full items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="block break-words text-sm font-semibold leading-5">
                    {size.label}
                  </span>
                  <span className="mt-0.5 block text-xs tabular-nums text-brand-chocolate/70">
                    {formatDimensions(size.widthIn, size.heightIn)}
                  </span>
                </div>
                <div className="shrink-0 text-right">
                  <span className="block text-sm font-semibold tabular-nums text-brand-chocolate">
                    {formatUsdCents(size.priceUsdCents)}
                  </span>
                  {showCompareAt ? (
                    <span className="mt-0.5 block text-xs tabular-nums text-brand-chocolate/65 line-through">
                      {formatUsdCents(size.compareAtUsdCents)}
                    </span>
                  ) : null}
                </div>
              </div>

              {attrEntries.length > 0 || showCompareAt ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {attrEntries.map(([key, value]) => (
                    <span
                      key={key}
                      className="rounded-soft border border-brand-camel/40 bg-brand-white/85 px-2 py-0.5 text-[11px] font-medium text-brand-chocolate/80"
                    >
                      {formatAttributeLabel(key)}: {value}
                    </span>
                  ))}
                  {showCompareAt ? (
                    <span className="rounded-soft bg-brand-chocolate px-2 py-0.5 text-[11px] font-semibold text-brand-white">
                      {size.discountPercent}% off
                    </span>
                  ) : null}
                </div>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
