"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import type {
  AdminCategory,
  AdminProductsQuery,
  ProductSummary,
} from "@/server/validators/catalog";

import {
  AdminBadge,
  AdminEmptyState,
  AdminErrorBanner,
  AdminLoadingState,
} from "../admin-feedback";
import { listAdminCategories, listAdminProducts } from "./admin-api-client";
import { formatUsdCents } from "./admin-format";

export type AdminProductsListState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "loaded"; products: ProductSummary[] };

export function AdminProductsListPage({ role }: { role: "admin" | "staff" }) {
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] =
    useState<AdminProductsQuery["status"]>("all");
  const [searchText, setSearchText] = useState("");
  const [reloadCount, setReloadCount] = useState(0);
  const [catReloadCount, setCatReloadCount] = useState(0);
  const [categoriesState, setCategoriesState] = useState<{
    key: number;
    categories: AdminCategory[];
    error: string | null;
  }>({ key: -1, categories: [], error: null });
  const [result, setResult] = useState<{
    key: string;
    state: Exclude<AdminProductsListState, { kind: "loading" }>;
  } | null>(null);
  const activeReqRef = useRef(0);

  const requestKey = `${categoryFilter}:${statusFilter}:${reloadCount}`;

  useEffect(() => {
    const controller = new AbortController();
    void listAdminCategories({ signal: controller.signal }).then((res) => {
      if (controller.signal.aborted) return;
      if (!res.ok) {
        if (res.aborted) return;
        setCategoriesState({
          key: catReloadCount,
          categories: [],
          error: res.error.message,
        });
        return;
      }
      setCategoriesState({
        key: catReloadCount,
        categories: res.data,
        error: null,
      });
    });
    return () => controller.abort();
  }, [catReloadCount]);

  useEffect(() => {
    const controller = new AbortController();
    const requestId = activeReqRef.current + 1;
    activeReqRef.current = requestId;

    void listAdminProducts(
      {
        ...(categoryFilter ? { category: categoryFilter } : {}),
        status: statusFilter,
      },
      { signal: controller.signal },
    ).then((res) => {
      if (controller.signal.aborted || activeReqRef.current !== requestId) {
        return;
      }
      if (!res.ok) {
        if (res.aborted) return;
        setResult({
          key: requestKey,
          state: { kind: "error", message: res.error.message },
        });
        return;
      }
      setResult({
        key: requestKey,
        state: { kind: "loaded", products: res.data },
      });
    });

    return () => controller.abort();
  }, [categoryFilter, statusFilter, reloadCount, requestKey]);

  const filteredState: AdminProductsListState = useMemo(() => {
    const rawState: AdminProductsListState =
      result && result.key === requestKey ? result.state : { kind: "loading" };
    if (rawState.kind !== "loaded") return rawState;
    const needle = searchText.trim().toLowerCase();
    if (!needle) return rawState;
    return {
      kind: "loaded",
      products: rawState.products.filter(
        (product) =>
          product.name.toLowerCase().includes(needle) ||
          product.slug.toLowerCase().includes(needle) ||
          product.productType.toLowerCase().includes(needle),
      ),
    };
  }, [result, requestKey, searchText]);

  const handleResetFilters = useCallback(() => {
    setCategoryFilter("");
    setStatusFilter("all");
    setSearchText("");
  }, []);

  const handleRetry = useCallback(() => {
    setReloadCount((count) => count + 1);
  }, []);

  const handleRetryCategories = useCallback(() => {
    setCatReloadCount((count) => count + 1);
  }, []);

  return (
    <AdminProductsListContent
      role={role}
      categories={categoriesState.categories}
      categoriesError={
        categoriesState.key === catReloadCount ? categoriesState.error : null
      }
      categoryFilter={categoryFilter}
      statusFilter={statusFilter}
      searchText={searchText}
      state={filteredState}
      onCategoryFilterChange={setCategoryFilter}
      onStatusFilterChange={setStatusFilter}
      onSearchTextChange={setSearchText}
      onResetFilters={handleResetFilters}
      onRetry={handleRetry}
      onRetryCategories={handleRetryCategories}
    />
  );
}

export function AdminProductsListContent({
  role,
  categories,
  categoriesError = null,
  categoryFilter,
  statusFilter,
  searchText,
  state,
  onCategoryFilterChange,
  onStatusFilterChange,
  onSearchTextChange,
  onResetFilters,
  onRetry,
  onRetryCategories,
}: {
  role: "admin" | "staff";
  categories: AdminCategory[];
  categoriesError?: string | null;
  categoryFilter: string;
  statusFilter: AdminProductsQuery["status"];
  searchText: string;
  state: AdminProductsListState;
  onCategoryFilterChange: (slug: string) => void;
  onStatusFilterChange: (status: AdminProductsQuery["status"]) => void;
  onSearchTextChange: (value: string) => void;
  onResetFilters: () => void;
  onRetry: () => void;
  onRetryCategories?: () => void;
}) {
  const hasActiveFilters =
    categoryFilter !== "" || statusFilter !== "all" || searchText.trim() !== "";

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 border-b border-brand-camel/35 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
            Catalogue
          </p>
          <h1 className="mt-2 font-display text-4xl leading-tight text-brand-chocolate sm:text-5xl">
            Products
          </h1>
          <p className="mt-2 text-sm text-brand-chocolate/75">
            {role === "staff"
              ? "Read-only product catalogue (includes archived records)."
              : "Browse, filter, create, and edit products."}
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

      <section
        aria-label="Product filters"
        className="grid gap-4 rounded-panel border border-brand-camel/40 bg-brand-papaya/20 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_13rem_12rem_auto] lg:items-end"
      >
        <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-brand-chocolate/70">
          Filter loaded products
          <input
            type="search"
            value={searchText}
            placeholder="Name, slug, or type…"
            onChange={(event) => onSearchTextChange(event.currentTarget.value)}
            className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal normal-case tracking-normal text-brand-chocolate"
          />
        </label>

        <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-brand-chocolate/70">
          Category (API)
          <select
            value={categoryFilter}
            onChange={(event) =>
              onCategoryFilterChange(event.currentTarget.value)
            }
            className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal normal-case tracking-normal text-brand-chocolate"
          >
            <option value="">All categories</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.slug}>
                {cat.name}
                {cat.active ? "" : " (Archived)"}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-brand-chocolate/70">
          Status (API)
          <select
            value={statusFilter}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (
                value === "all" ||
                value === "active" ||
                value === "archived"
              ) {
                onStatusFilterChange(value);
              }
            }}
            className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal normal-case tracking-normal text-brand-chocolate"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </label>

        {hasActiveFilters ? (
          <button
            type="button"
            onClick={onResetFilters}
            className="min-h-11 rounded-soft border border-brand-chocolate px-4 text-xs font-semibold uppercase tracking-wide text-brand-chocolate hover:bg-brand-papaya/60"
          >
            Reset filters
          </button>
        ) : null}
      </section>

      {categoriesError ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-soft border border-amber-700/40 bg-amber-50 p-3.5 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <p>
            <strong>Category filters could not be loaded:</strong>{" "}
            {categoriesError} You can still browse and filter the product list.
          </p>
          {onRetryCategories ? (
            <button
              type="button"
              onClick={onRetryCategories}
              className="min-h-9 shrink-0 rounded-soft border border-amber-800/50 bg-white px-3 text-xs font-semibold uppercase tracking-wide text-amber-950 hover:bg-amber-100/60"
            >
              Retry categories
            </button>
          ) : null}
        </div>
      ) : null}

      {state.kind === "loading" ? (
        <AdminLoadingState label="Loading products…" />
      ) : state.kind === "error" ? (
        <AdminErrorBanner message={state.message} onRetry={onRetry} />
      ) : state.products.length === 0 ? (
        <AdminEmptyState
          title={hasActiveFilters ? "No matching products" : "No products yet"}
          message={
            hasActiveFilters
              ? "Try adjusting your category, status, or text filter."
              : "Create your first product draft to get started."
          }
          action={
            hasActiveFilters ? (
              <button
                type="button"
                onClick={onResetFilters}
                className="min-h-11 rounded-soft border border-brand-chocolate px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/60"
              >
                Reset filters
              </button>
            ) : role === "admin" ? (
              <Link
                href="/admin/products/new"
                className="inline-flex min-h-11 items-center rounded-soft bg-brand-chocolate px-5 text-sm font-semibold text-brand-white hover:bg-[#74421f]"
              >
                New product
              </Link>
            ) : null
          }
        />
      ) : (
        <>
          <p className="text-xs text-brand-chocolate/70">
            Showing {state.products.length}{" "}
            {state.products.length === 1 ? "product" : "products"}
          </p>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-panel border border-brand-camel/40 bg-brand-white md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-brand-camel/35 bg-brand-papaya/30 text-xs font-semibold uppercase tracking-[0.1em] text-brand-chocolate/75">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Mode</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Compare-at</th>
                  <th className="px-4 py-3 text-right">Images</th>
                  <th className="px-4 py-3 text-right">Sizes</th>
                  <th className="px-4 py-3 text-right">From</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-camel/25">
                {state.products.map((product) => (
                  <tr key={product.id} className="hover:bg-brand-papaya/15">
                    <td className="px-4 py-3">
                      <Link
                        href={`/admin/products/${product.id}`}
                        className="font-semibold text-brand-chocolate underline-offset-4 hover:underline"
                      >
                        {product.name}
                      </Link>
                      <p className="mt-0.5 font-mono text-xs text-brand-chocolate/60">
                        {product.slug}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-brand-chocolate/80">
                      {product.category.name}
                    </td>
                    <td className="px-4 py-3">
                      <AdminBadge tone={product.purchaseMode}>
                        {product.purchaseMode === "buy" ? "Buy" : "Quote"}
                      </AdminBadge>
                    </td>
                    <td className="px-4 py-3">
                      <AdminBadge tone={product.active ? "active" : "archived"}>
                        {product.active ? "Active" : "Archived"}
                      </AdminBadge>
                    </td>
                    <td className="px-4 py-3 text-xs text-brand-chocolate/80">
                      {product.compareAtEnabled
                        ? "Compare-at on"
                        : "Compare-at off"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {product.imageCount}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {product.activeSizeCount}
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums">
                      {product.purchaseMode === "quote"
                        ? "Quote only"
                        : product.fromPriceUsdCents !== null
                          ? formatUsdCents(product.fromPriceUsdCents)
                          : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="space-y-3 md:hidden">
            {state.products.map((product) => (
              <li
                key={product.id}
                className="rounded-panel border border-brand-camel/40 bg-brand-white p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      href={`/admin/products/${product.id}`}
                      className="font-display text-xl text-brand-chocolate underline-offset-4 hover:underline"
                    >
                      {product.name}
                    </Link>
                    <p className="mt-0.5 break-all font-mono text-xs text-brand-chocolate/60">
                      {product.slug}
                    </p>
                  </div>
                  <AdminBadge tone={product.active ? "active" : "archived"}>
                    {product.active ? "Active" : "Archived"}
                  </AdminBadge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <AdminBadge tone={product.purchaseMode}>
                    {product.purchaseMode === "buy" ? "Buy" : "Quote"}
                  </AdminBadge>
                  <AdminBadge tone="neutral">
                    {product.compareAtEnabled
                      ? "Compare-at on"
                      : "Compare-at off"}
                  </AdminBadge>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-brand-camel/25 pt-3 text-xs text-brand-chocolate/80">
                  <div>
                    <dt className="text-brand-chocolate/60">Category</dt>
                    <dd>{product.category.name}</dd>
                  </div>
                  <div>
                    <dt className="text-brand-chocolate/60">From</dt>
                    <dd className="font-medium text-brand-chocolate">
                      {product.purchaseMode === "quote"
                        ? "Quote only"
                        : product.fromPriceUsdCents !== null
                          ? formatUsdCents(product.fromPriceUsdCents)
                          : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-brand-chocolate/60">Images</dt>
                    <dd>{product.imageCount}</dd>
                  </div>
                  <div>
                    <dt className="text-brand-chocolate/60">Active sizes</dt>
                    <dd>{product.activeSizeCount}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
