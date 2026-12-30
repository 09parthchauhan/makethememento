"use client";

import { AdminErrorBanner } from "@/features/admin/admin-feedback";

// In Next.js 16.3.0+ (16.5.3 installed), `unstable_retry` was stabilized as
// `retry` and re-fetches/re-renders Server Components; `reset` only clears the
// client error boundary state.
export default function AdminError({
  retry,
}: {
  error: unknown;
  reset: () => void;
  retry: () => void;
}) {
  return (
    <section className="space-y-4 py-8">
      <h1 className="font-display text-3xl text-brand-chocolate">
        Catalogue admin is temporarily unavailable
      </h1>
      <AdminErrorBanner
        message="Something went wrong while loading this admin screen."
        onRetry={retry}
      />
    </section>
  );
}
