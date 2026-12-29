"use client";

import { useCallback, useState } from "react";
import Image from "next/image";

import {
  formatEdgeModeLabel,
  type PublicTemplate,
} from "./product-detail-helpers";

export function ProductTemplatePreview({
  templates,
  selectedSizeLabel,
}: {
  templates: readonly PublicTemplate[];
  selectedSizeLabel?: string;
}) {
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const markFailed = useCallback((url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  if (templates.length === 0) return null;

  return (
    <section
      aria-labelledby="template-specs-heading"
      className="space-y-4 border-t border-brand-camel/35 pt-8"
    >
      <div className="space-y-1">
        <h2
          id="template-specs-heading"
          className="font-display text-2xl text-brand-chocolate"
        >
          Finish &amp; print options
        </h2>
        <p className="text-sm leading-6 text-brand-chocolate/75">
          {selectedSizeLabel
            ? `Compatible print templates for ${selectedSizeLabel}.`
            : "Active print templates available for this product."}
        </p>
      </div>

      <ul className="grid gap-4 sm:grid-cols-2">
        {templates.map((template) => {
          const thumbFailed = failedUrls.has(template.templateImageUrl);
          return (
            <li
              key={template.id}
              className="flex gap-4 rounded-panel border border-brand-camel/40 bg-brand-white p-4"
            >
              <div className="relative size-20 shrink-0 overflow-hidden rounded-soft border border-brand-camel/35 bg-brand-papaya/20">
                {thumbFailed ? (
                  <div
                    role="img"
                    aria-label={`Preview unavailable for ${template.variantLabel}`}
                    className="flex h-full w-full items-center justify-center p-1 text-center text-[10px] font-medium leading-tight text-brand-chocolate/70"
                  >
                    Preview unavailable
                  </div>
                ) : (
                  <Image
                    src={template.templateImageUrl}
                    alt={`${template.variantLabel} print template`}
                    fill
                    sizes="80px"
                    onError={() => markFailed(template.templateImageUrl)}
                    className="object-contain"
                  />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="break-words text-sm font-semibold text-brand-chocolate">
                    {template.variantLabel}
                  </h3>
                  <span className="rounded-soft border border-brand-camel/45 bg-brand-papaya/35 px-2 py-0.5 text-[11px] font-medium text-brand-chocolate">
                    {template.sizeId === null ? "All sizes" : "Selected size"}
                  </span>
                </div>

                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-brand-chocolate/80">
                  <div>
                    <dt className="text-brand-chocolate/60">Edge finish</dt>
                    <dd className="font-medium">
                      {formatEdgeModeLabel(template.edgeMode)}
                    </dd>
                  </div>
                  {template.material ? (
                    <div>
                      <dt className="text-brand-chocolate/60">Material</dt>
                      <dd className="break-words font-medium">
                        {template.material}
                      </dd>
                    </div>
                  ) : null}
                  {template.thicknessMm !== null ? (
                    <div>
                      <dt className="text-brand-chocolate/60">Thickness</dt>
                      <dd className="font-medium tabular-nums">
                        {template.thicknessMm} mm
                      </dd>
                    </div>
                  ) : null}
                </dl>

                <details className="rounded-soft border border-brand-camel/30 bg-brand-papaya/15 px-3 py-2 text-xs text-brand-chocolate/80">
                  <summary className="cursor-pointer font-medium text-brand-chocolate">
                    Technical print details
                  </summary>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
                    <div>
                      <dt className="text-brand-chocolate/60">Bleed</dt>
                      <dd className="font-medium tabular-nums">
                        {template.bleedPx} px
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-brand-chocolate/60">
                        Print area (natural image px)
                      </dt>
                      <dd className="font-mono text-[11px] tabular-nums text-brand-chocolate">
                        {template.printArea.width} × {template.printArea.height}{" "}
                        at ({template.printArea.x}, {template.printArea.y})
                      </dd>
                    </div>
                  </dl>
                </details>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
