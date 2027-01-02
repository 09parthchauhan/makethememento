"use client";

import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import Image from "next/image";

import {
  clampImageIndex,
  resolveImageAlt,
  type PublicProductImage,
} from "./product-detail-helpers";

export function ProductImageGallery({
  images,
  productName,
}: {
  images: readonly PublicProductImage[];
  productName: string;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const thumbRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const safeIndex = clampImageIndex(selectedIndex, images.length);
  const activeImage = images[safeIndex];

  const markFailed = useCallback((url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  const selectAndFocus = useCallback(
    (nextIndex: number) => {
      const clamped = clampImageIndex(nextIndex, images.length);
      setSelectedIndex(clamped);
      thumbRefs.current[clamped]?.focus();
    },
    [images.length],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (images.length <= 1) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        selectAndFocus((safeIndex + 1) % images.length);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        selectAndFocus((safeIndex - 1 + images.length) % images.length);
      } else if (event.key === "Home") {
        event.preventDefault();
        selectAndFocus(0);
      } else if (event.key === "End") {
        event.preventDefault();
        selectAndFocus(images.length - 1);
      }
    },
    [images.length, safeIndex, selectAndFocus],
  );

  if (!activeImage) {
    return (
      <div
        role="img"
        aria-label={`No product image available for ${productName}`}
        className="flex aspect-square w-full flex-col items-center justify-center rounded-panel border border-brand-camel/40 bg-brand-papaya/25 p-8 text-center"
      >
        <p className="font-display text-2xl text-brand-chocolate/75">
          Photo coming soon
        </p>
        <p className="mt-2 max-w-xs text-sm text-brand-chocolate/65">
          No product images are available yet for this item.
        </p>
      </div>
    );
  }

  const activeAlt = resolveImageAlt(activeImage, productName, safeIndex);
  const activeFailed = failedUrls.has(activeImage.url);

  return (
    <div className="min-w-0 space-y-4">
      <div className="relative aspect-square w-full overflow-hidden rounded-panel border border-brand-camel/35 bg-brand-papaya/20">
        {activeFailed ? (
          <div
            role="img"
            aria-label={`Image unavailable: ${activeAlt}`}
            className="flex h-full w-full flex-col items-center justify-center p-8 text-center"
          >
            <p className="font-display text-2xl text-brand-chocolate/75">
              Image unavailable
            </p>
            <p className="mt-2 max-w-xs text-sm text-brand-chocolate/65">
              This product photo could not be loaded right now.
            </p>
          </div>
        ) : (
          <Image
            key={activeImage.url}
            src={activeImage.url}
            alt={activeAlt}
            fill
            priority={safeIndex === 0}
            sizes="(max-width: 1024px) 100vw, 52vw"
            onError={() => markFailed(activeImage.url)}
            className="object-cover"
          />
        )}
        {images.length > 1 ? (
          <>
            <span
              aria-hidden="true"
              className="absolute bottom-3 right-3 rounded-soft border border-brand-camel/40 bg-brand-white/95 px-2.5 py-1 text-xs font-semibold tabular-nums text-brand-chocolate shadow-sm"
            >
              {safeIndex + 1} / {images.length}
            </span>
            <span role="status" aria-live="polite" className="sr-only">
              {activeFailed
                ? `Image ${safeIndex + 1} of ${images.length} unavailable: ${activeAlt}`
                : `Image ${safeIndex + 1} of ${images.length}: ${activeAlt}`}
            </span>
          </>
        ) : null}
      </div>

      {images.length > 1 ? (
        <div
          role="group"
          aria-label={`${productName} gallery thumbnails`}
          onKeyDown={handleKeyDown}
          className="flex gap-3 overflow-x-auto pb-1"
        >
          {images.map((image, index) => {
            const isSelected = index === safeIndex;
            const thumbAlt = resolveImageAlt(image, productName, index);
            const thumbFailed = failedUrls.has(image.url);
            return (
              <button
                key={`${image.url}-${index}`}
                ref={(node) => {
                  thumbRefs.current[index] = node;
                }}
                type="button"
                tabIndex={isSelected ? 0 : -1}
                aria-pressed={isSelected}
                aria-label={`View image ${index + 1} of ${images.length}: ${thumbAlt}${thumbFailed ? " (unavailable)" : ""}`}
                onClick={() => setSelectedIndex(index)}
                className={`relative size-20 shrink-0 overflow-hidden rounded-soft border bg-brand-papaya/20 transition-all sm:size-22 ${
                  isSelected
                    ? "border-brand-chocolate ring-2 ring-brand-chocolate ring-offset-2"
                    : "border-brand-camel/45 opacity-80 hover:border-brand-chocolate hover:opacity-100"
                }`}
              >
                {thumbFailed ? (
                  <span className="flex h-full w-full items-center justify-center p-1 text-center text-[10px] font-medium leading-tight text-brand-chocolate/70">
                    Unavailable
                  </span>
                ) : (
                  <Image
                    src={image.url}
                    alt=""
                    fill
                    sizes="88px"
                    onError={() => markFailed(image.url)}
                    className="object-cover"
                  />
                )}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
