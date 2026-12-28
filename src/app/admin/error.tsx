"use client";

import { AdminErrorBanner } from "@/features/admin/admin-feedback";

export default function AdminError({ reset }: { reset: () => void }) {
  return (
    <section className="space-y-4 py-8">
      <h1 className="font-display text-3xl text-brand-chocolate">
        Catalogue admin is temporarily unavailable
      </h1>
      <AdminErrorBanner
        message="Something went wrong while loading this admin screen."
        onRetry={reset}
      />
    </section>
  );
}
