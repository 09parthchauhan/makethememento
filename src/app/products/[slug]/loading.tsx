export default function ProductLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="storefront-pdp-shell min-h-screen bg-brand-white"
    >
      <span className="sr-only">Loading product details…</span>
      <div className="mx-auto max-w-page px-shell pb-20 pt-8 sm:pt-12">
        <div
          aria-hidden="true"
          className="mb-8 h-4 w-56 animate-pulse rounded-soft bg-brand-papaya/60 motion-reduce:animate-none"
        />
        <div
          aria-hidden="true"
          className="grid gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-14"
        >
          <div className="space-y-4">
            <div className="aspect-square w-full animate-pulse rounded-panel bg-brand-papaya/50 motion-reduce:animate-none" />
            <div className="flex gap-3">
              <div className="size-20 animate-pulse rounded-soft bg-brand-papaya/45 motion-reduce:animate-none" />
              <div className="size-20 animate-pulse rounded-soft bg-brand-papaya/45 motion-reduce:animate-none" />
              <div className="size-20 animate-pulse rounded-soft bg-brand-papaya/45 motion-reduce:animate-none" />
            </div>
          </div>
          <div className="space-y-5">
            <div className="h-3 w-40 animate-pulse rounded-soft bg-brand-papaya/55 motion-reduce:animate-none" />
            <div className="h-12 w-3/4 animate-pulse rounded-soft bg-brand-papaya/60 motion-reduce:animate-none" />
            <div className="h-20 w-full animate-pulse rounded-soft bg-brand-papaya/40 motion-reduce:animate-none" />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="h-20 animate-pulse rounded-soft bg-brand-papaya/45 motion-reduce:animate-none" />
              <div className="h-20 animate-pulse rounded-soft bg-brand-papaya/45 motion-reduce:animate-none" />
            </div>
            <div className="h-12 w-full animate-pulse rounded-soft bg-brand-papaya/60 motion-reduce:animate-none" />
          </div>
        </div>
      </div>
    </div>
  );
}
