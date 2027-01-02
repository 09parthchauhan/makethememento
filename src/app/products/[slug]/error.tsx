"use client";

import Link from "next/link";

export default function ProductError({
  retry,
}: {
  error: unknown;
  reset: () => void;
  retry: () => void;
}) {
  return (
    <div className="storefront-pdp-shell min-h-screen bg-brand-white text-brand-chocolate">
      <main className="mx-auto max-w-2xl space-y-5 px-shell py-20">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Storefront
        </p>
        <h1 className="font-display text-4xl text-brand-chocolate">
          This product could not be loaded
        </h1>
        <p
          role="alert"
          className="rounded-soft border border-red-900/25 bg-red-50/70 p-4 text-sm leading-6 text-red-950"
        >
          Something went wrong while loading this product. Please try again.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <button
            type="button"
            onClick={retry}
            className="min-h-11 rounded-soft bg-brand-chocolate px-5 text-sm font-semibold text-brand-white hover:bg-[#74421f]"
          >
            Try again
          </button>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-soft border border-brand-chocolate px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/40"
          >
            Back to home
          </Link>
        </div>
      </main>
    </div>
  );
}
