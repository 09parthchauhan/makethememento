"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

import type {
  AdminCategory,
  ProductSummary,
} from "@/server/validators/catalog";

import {
  AdminEmptyState,
  AdminErrorBanner,
  AdminLoadingState,
} from "../admin-feedback";
import { listAdminCategories, listAdminProducts } from "./admin-api-client";

export type AdminDashboardState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "loaded";
      categories: AdminCategory[];
      products: ProductSummary[];
    };

export function AdminDashboardPage({ role }: { role: "admin" | "staff" }) {
  const [reloadCount, setReloadCount] = useState(0);
  const [result, setResult] = useState<{
    key: number;
    state: Exclude<AdminDashboardState, { kind: "loading" }>;
  } | null>(null);
  const activeReqRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const requestId = activeReqRef.current + 1;
    activeReqRef.current = requestId;

    void Promise.all([
      listAdminCategories({ signal: controller.signal }),
      listAdminProducts({ status: "all" }, { signal: controller.signal }),
    ]).then(([catRes, prodRes]) => {
      if (controller.signal.aborted || activeReqRef.current !== requestId) {
        return;
      }
      if (!catRes.ok) {
        if (catRes.aborted) return;
        setResult({
          key: reloadCount,
          state: { kind: "error", message: catRes.error.message },
        });
        return;
      }
      if (!prodRes.ok) {
        if (prodRes.aborted) return;
        setResult({
          key: reloadCount,
          state: { kind: "error", message: prodRes.error.message },
        });
        return;
      }
      setResult({
        key: reloadCount,
        state: {
          kind: "loaded",
          categories: catRes.data,
          products: prodRes.data,
        },
      });
    });

    return () => controller.abort();
  }, [reloadCount]);

  const handleRetry = useCallback(() => {
    setReloadCount((count) => count + 1);
  }, []);

  const viewState: AdminDashboardState =
    result && result.key === reloadCount ? result.state : { kind: "loading" };

  return (
    <AdminDashboardContent
      role={role}
      state={viewState}
      onRetry={handleRetry}
    />
  );
}

export function AdminDashboardContent({
  role,
  state,
  onRetry,
}: {
  role: "admin" | "staff";
  state: AdminDashboardState;
  onRetry: () => void;
}) {
  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 border-b border-brand-camel/35 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
            Internal tool
          </p>
          <h1 className="mt-2 font-display text-4xl leading-tight text-brand-chocolate sm:text-5xl">
            Catalogue overview
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-brand-chocolate/75">
            Manage the four fixed categories and catalogue products backed by
            the live Phase 2a APIs.
          </p>
        </div>
        {role === "admin" ? (
          <Link
            href="/admin/products/new"
            className="inline-flex min-h-11 w-fit shrink-0 items-center rounded-soft bg-brand-chocolate px-5 text-sm font-semibold text-brand-white hover:bg-[#74421f]"
          >
            New product
          </Link>
        ) : null}
      </header>

      {state.kind === "loading" ? (
        <AdminLoadingState label="Loading catalogue summary…" />
      ) : state.kind === "error" ? (
        <AdminErrorBanner message={state.message} onRetry={onRetry} />
      ) : state.categories.length === 0 && state.products.length === 0 ? (
        <AdminEmptyState
          title="No catalogue records yet"
          message="Categories and products returned from the server will appear here."
        />
      ) : (
        <>
          <section
            aria-label="Catalogue counts"
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <SummaryCard
              label="Categories"
              value={state.categories.length}
              detail={`${state.categories.filter((c) => c.active).length} active · ${state.categories.filter((c) => !c.active).length} archived`}
              href="/admin/categories"
            />
            <SummaryCard
              label="Products"
              value={state.products.length}
              detail={`${state.products.filter((p) => p.active).length} active · ${state.products.filter((p) => !p.active).length} archived`}
              href="/admin/products"
            />
            <SummaryCard
              label="Buy products"
              value={
                state.products.filter((p) => p.purchaseMode === "buy").length
              }
              detail="Priced sizes & checkout"
              href="/admin/products"
            />
            <SummaryCard
              label="Quote products"
              value={
                state.products.filter((p) => p.purchaseMode === "quote").length
              }
              detail="Requirement form only"
              href="/admin/products"
            />
          </section>

          <section className="grid gap-4 md:grid-cols-2">
            <Link
              href="/admin/categories"
              className="group rounded-panel border border-brand-camel/45 bg-brand-white p-6 transition-colors hover:border-brand-chocolate hover:bg-brand-papaya/25"
            >
              <h2 className="font-display text-2xl text-brand-chocolate">
                Categories
              </h2>
              <p className="mt-2 text-sm leading-6 text-brand-chocolate/75">
                View, edit, sort, archive, or restore the four fixed categories.
                Category creation is deferred.
              </p>
              <span className="mt-4 inline-block text-sm font-semibold text-brand-chocolate underline underline-offset-4">
                Manage categories
              </span>
            </Link>

            <Link
              href="/admin/products"
              className="group rounded-panel border border-brand-camel/45 bg-brand-white p-6 transition-colors hover:border-brand-chocolate hover:bg-brand-papaya/25"
            >
              <h2 className="font-display text-2xl text-brand-chocolate">
                Products
              </h2>
              <p className="mt-2 text-sm leading-6 text-brand-chocolate/75">
                Filter products by category or status, create inactive drafts,
                and edit core product fields, purchase mode, and compare-at
                pricing flags.
              </p>
              <span className="mt-4 inline-block text-sm font-semibold text-brand-chocolate underline underline-offset-4">
                Manage products
              </span>
            </Link>
          </section>

          <section className="rounded-panel border border-brand-camel/35 bg-brand-papaya/25 p-5 text-sm leading-6 text-brand-chocolate/80">
            <strong className="text-brand-chocolate">Catalogue tools:</strong>{" "}
            Open any product detail page to manage gallery images, sizes &amp;
            compare-at pricing, and templates.
          </section>
        </>
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  detail,
  href,
}: {
  label: string;
  value: number;
  detail: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="rounded-panel border border-brand-camel/40 bg-brand-white p-5 transition-colors hover:border-brand-chocolate/60"
    >
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-chocolate/65">
        {label}
      </p>
      <p className="mt-2 font-display text-4xl text-brand-chocolate">{value}</p>
      <p className="mt-1 text-xs text-brand-chocolate/70">{detail}</p>
    </Link>
  );
}
