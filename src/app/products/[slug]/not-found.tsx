import Link from "next/link";

export default function ProductNotFound() {
  return (
    <div className="storefront-pdp-shell min-h-screen bg-brand-white text-brand-chocolate">
      <main className="mx-auto max-w-2xl space-y-5 px-shell py-20">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Catalogue
        </p>
        <h1 className="font-display text-4xl text-brand-chocolate">
          Product not found
        </h1>
        <p className="text-sm leading-6 text-brand-chocolate/75">
          This product may no longer be available or the link may be incorrect.
        </p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center rounded-soft border border-brand-chocolate px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/40"
        >
          Back to home
        </Link>
      </main>
    </div>
  );
}
