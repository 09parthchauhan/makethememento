"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";

import {
  adminProductPatchSchema,
  type AdminCategory,
  type AdminProductDetail,
  type AdminSize,
  type PurchaseMode,
} from "@/server/validators/catalog";

import {
  AdminBadge,
  AdminErrorBanner,
  AdminLoadingState,
  AdminSuccessBanner,
} from "../admin-feedback";
import { AdminTimestamp } from "../admin-timestamp";
import {
  getAdminProduct,
  listAdminCategories,
  updateAdminProduct,
} from "./admin-api-client";
import { buildActivationChecklist, normalizeDescription } from "./admin-format";
import { AdminSizesEditor } from "./admin-sizes-editor";

export type ProductDetailFormValues = {
  categoryId: string;
  name: string;
  slug: string;
  description: string;
  productType: string;
  purchaseMode: PurchaseMode;
  sortOrder: string;
  active: boolean;
  compareAtEnabled: boolean;
};

export type AdminProductDetailState =
  | { kind: "loading" }
  | { kind: "not_found" }
  | { kind: "error"; message: string }
  | {
      kind: "loaded";
      product: AdminProductDetail;
      categories: AdminCategory[];
    };

function toFormValues(product: AdminProductDetail): ProductDetailFormValues {
  return {
    categoryId: product.category.id,
    name: product.name,
    slug: product.slug,
    description: product.description,
    productType: product.productType,
    purchaseMode: product.purchaseMode,
    sortOrder: String(product.sortOrder),
    active: product.active,
    compareAtEnabled: product.compareAtEnabled,
  };
}

/**
 * Computes the minimal PATCH payload against the latest server product state
 * while preserving unsaved form edits and never touching imageKeys.
 */
export function buildProductPatchChanges(
  current: AdminProductDetail,
  formValues: ProductDetailFormValues,
  sortOrderNum: number,
): Record<string, unknown> {
  const normalizedDesc = normalizeDescription(formValues.description);
  const changes: Record<string, unknown> = {
    expectedUpdatedAt: current.updatedAt,
  };
  if (formValues.categoryId !== current.category.id) {
    changes.categoryId = formValues.categoryId;
  }
  if (formValues.name !== current.name) changes.name = formValues.name;
  if (formValues.slug.trim() !== current.slug) {
    changes.slug = formValues.slug.trim();
  }
  if (normalizedDesc !== current.description) {
    changes.description = normalizedDesc;
  }
  if (formValues.productType.trim() !== current.productType) {
    changes.productType = formValues.productType.trim();
  }
  if (formValues.purchaseMode !== current.purchaseMode) {
    changes.purchaseMode = formValues.purchaseMode;
  }
  if (sortOrderNum !== current.sortOrder) changes.sortOrder = sortOrderNum;
  if (formValues.active !== current.active) changes.active = formValues.active;
  if (formValues.compareAtEnabled !== current.compareAtEnabled) {
    changes.compareAtEnabled = formValues.compareAtEnabled;
  }
  return changes;
}

export function AdminProductDetailPage({
  role,
  productId,
}: {
  role: "admin" | "staff";
  productId: string;
}) {
  const [reloadCount, setReloadCount] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    state: Exclude<AdminProductDetailState, { kind: "loading" }>;
  } | null>(null);
  const [formValues, setFormValues] = useState<ProductDetailFormValues | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [staleWrite, setStaleWrite] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const activeReqRef = useRef(0);

  const requestKey = `${productId}:${reloadCount}`;

  useEffect(() => {
    const controller = new AbortController();
    const requestId = activeReqRef.current + 1;
    activeReqRef.current = requestId;

    void Promise.all([
      getAdminProduct(productId, { signal: controller.signal }),
      listAdminCategories({ signal: controller.signal }),
    ]).then(([prodRes, catRes]) => {
      if (controller.signal.aborted || activeReqRef.current !== requestId) {
        return;
      }
      if (!prodRes.ok) {
        if (prodRes.aborted) return;
        setResult({
          key: requestKey,
          state:
            prodRes.error.code === "not_found"
              ? { kind: "not_found" }
              : { kind: "error", message: prodRes.error.message },
        });
        return;
      }
      if (!catRes.ok) {
        if (catRes.aborted) return;
        setResult({
          key: requestKey,
          state: { kind: "error", message: catRes.error.message },
        });
        return;
      }
      setResult({
        key: requestKey,
        state: {
          kind: "loaded",
          product: prodRes.data,
          categories: catRes.data,
        },
      });
      setFormValues(toFormValues(prodRes.data));
    });

    return () => controller.abort();
  }, [productId, reloadCount, requestKey]);

  const handleRetry = useCallback(() => {
    setErrorMessage(null);
    setStaleWrite(false);
    setSuccessMessage(null);
    setReloadCount((count) => count + 1);
  }, []);

  const handleFieldChange = useCallback(
    <K extends keyof ProductDetailFormValues>(
      field: K,
      value: ProductDetailFormValues[K],
    ) => {
      setFormValues((prev) => (prev ? { ...prev, [field]: value } : prev));
    },
    [],
  );

  const handleSubmit = useCallback(async () => {
    if (
      role !== "admin" ||
      saving ||
      !result ||
      result.key !== requestKey ||
      result.state.kind !== "loaded" ||
      !formValues
    ) {
      return;
    }

    const current = result.state.product;
    const sortOrderNum = Number(formValues.sortOrder);
    if (formValues.sortOrder.trim() === "" || !Number.isInteger(sortOrderNum)) {
      setErrorMessage("Sort order must be a whole number from 0 to 10000.");
      setStaleWrite(false);
      return;
    }

    const changes = buildProductPatchChanges(current, formValues, sortOrderNum);

    if (Object.keys(changes).length === 1) {
      setSuccessMessage("No changes to save.");
      setErrorMessage(null);
      return;
    }

    const parsed = adminProductPatchSchema.safeParse(changes);
    if (!parsed.success) {
      setErrorMessage(
        "Please check all fields (valid slug, product type, description, and sort order 0–10000).",
      );
      setStaleWrite(false);
      return;
    }

    setSaving(true);
    setErrorMessage(null);
    setStaleWrite(false);
    setSuccessMessage(null);

    const res = await updateAdminProduct(current.id, parsed.data);
    setSaving(false);

    if (!res.ok) {
      if (res.aborted) return;
      setErrorMessage(res.error.message);
      setStaleWrite(res.error.code === "stale_write");
      return;
    }

    setResult({
      key: requestKey,
      state: {
        kind: "loaded",
        product: res.data,
        categories: result.state.categories,
      },
    });
    setFormValues(toFormValues(res.data));
    setSuccessMessage(`Saved "${res.data.name}".`);
  }, [role, saving, result, requestKey, formValues]);

  const handleSizeCreated = useCallback(
    (size: AdminSize) => {
      setResult((current) => {
        if (
          !current ||
          current.key !== requestKey ||
          current.state.kind !== "loaded"
        ) {
          return current;
        }
        return {
          key: current.key,
          state: {
            ...current.state,
            product: {
              ...current.state.product,
              sizes: [...current.state.product.sizes, size].sort(
                (a, b) => a.sortOrder - b.sortOrder,
              ),
            },
          },
        };
      });
    },
    [requestKey],
  );

  const handleSizeUpdated = useCallback(
    (size: AdminSize) => {
      setResult((current) => {
        if (
          !current ||
          current.key !== requestKey ||
          current.state.kind !== "loaded"
        ) {
          return current;
        }
        return {
          key: current.key,
          state: {
            ...current.state,
            product: {
              ...current.state.product,
              sizes: current.state.product.sizes
                .map((item) => (item.id === size.id ? size : item))
                .sort((a, b) => a.sortOrder - b.sortOrder),
            },
          },
        };
      });
    },
    [requestKey],
  );

  const viewState: AdminProductDetailState =
    result && result.key === requestKey ? result.state : { kind: "loading" };

  return (
    <AdminProductDetailContent
      role={role}
      state={viewState}
      formValues={formValues}
      saving={saving}
      errorMessage={errorMessage}
      staleWrite={staleWrite}
      successMessage={successMessage}
      onRetry={handleRetry}
      onFieldChange={handleFieldChange}
      onSubmit={handleSubmit}
      onSizeCreated={handleSizeCreated}
      onSizeUpdated={handleSizeUpdated}
    />
  );
}

export function AdminProductDetailContent({
  role,
  state,
  formValues,
  saving,
  errorMessage,
  staleWrite,
  successMessage,
  onRetry,
  onFieldChange,
  onSubmit,
  onSizeCreated,
  onSizeUpdated,
}: {
  role: "admin" | "staff";
  state: AdminProductDetailState;
  formValues: ProductDetailFormValues | null;
  saving: boolean;
  errorMessage: string | null;
  staleWrite: boolean;
  successMessage: string | null;
  onRetry: () => void;
  onFieldChange: <K extends keyof ProductDetailFormValues>(
    field: K,
    value: ProductDetailFormValues[K],
  ) => void;
  onSubmit: () => void;
  onSizeCreated?: (size: AdminSize) => void;
  onSizeUpdated?: (size: AdminSize) => void;
}) {
  if (state.kind === "loading") {
    return <AdminLoadingState label="Loading product…" />;
  }

  if (state.kind === "not_found") {
    return (
      <section className="max-w-2xl space-y-4 py-8">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Catalogue
        </p>
        <h1 className="font-display text-4xl text-brand-chocolate">
          Product not found
        </h1>
        <p className="text-sm text-brand-chocolate/75">
          The product may not exist or the ID may be invalid.
        </p>
        <Link
          href="/admin/products"
          className="inline-flex min-h-11 items-center rounded-soft border border-brand-chocolate px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/60"
        >
          Back to products
        </Link>
      </section>
    );
  }

  if (state.kind === "error") {
    return <AdminErrorBanner message={state.message} onRetry={onRetry} />;
  }

  const { product, categories } = state;
  const activeSizeCount = product.sizes.filter((size) => size.active).length;
  const selectedCategoryId = formValues?.categoryId ?? product.category.id;
  const selectedCategory =
    categories.find((cat) => cat.id === selectedCategoryId) ?? null;
  const checklist = buildActivationChecklist({
    purchaseMode: formValues?.purchaseMode ?? product.purchaseMode,
    categoryActive: selectedCategory?.active ?? true,
    imageCount: product.images.length,
    activeSizeCount,
  });

  return (
    <div className="space-y-8">
      <div>
        <Link
          href="/admin/products"
          className="inline-flex min-h-10 items-center text-sm font-semibold text-brand-chocolate underline underline-offset-4"
        >
          ← Back to products
        </Link>
      </div>

      <header className="flex flex-col gap-3 border-b border-brand-camel/35 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="break-words font-display text-4xl leading-tight text-brand-chocolate sm:text-5xl">
              {product.name}
            </h1>
            <AdminBadge tone={product.active ? "active" : "archived"}>
              {product.active ? "Active" : "Archived"}
            </AdminBadge>
            <AdminBadge tone={product.purchaseMode}>
              {product.purchaseMode === "buy" ? "Buy" : "Quote"}
            </AdminBadge>
          </div>
          <p className="mt-2 font-mono text-xs text-brand-chocolate/65">
            {product.slug} · Updated{" "}
            <AdminTimestamp isoString={product.updatedAt} />
          </p>
        </div>
        {role === "staff" ? (
          <AdminBadge tone="neutral">Read-only staff view</AdminBadge>
        ) : null}
      </header>

      {successMessage ? <AdminSuccessBanner message={successMessage} /> : null}
      {errorMessage ? (
        <AdminErrorBanner
          message={errorMessage}
          onRetry={staleWrite ? onRetry : undefined}
          retryLabel={staleWrite ? "Reload latest" : "Try again"}
        />
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <section className="rounded-panel border border-brand-camel/45 bg-brand-white p-5 sm:p-6">
          <h2 className="font-display text-2xl text-brand-chocolate">
            Product details
          </h2>

          {role === "admin" && formValues ? (
            <form
              className="mt-5 space-y-5"
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                onSubmit();
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-brand-chocolate">
                  Category
                  <select
                    value={formValues.categoryId}
                    onChange={(event) =>
                      onFieldChange("categoryId", event.currentTarget.value)
                    }
                    className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
                  >
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                        {cat.active ? "" : " (Archived)"}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm font-medium text-brand-chocolate">
                  Purchase mode
                  <select
                    value={formValues.purchaseMode}
                    disabled={activeSizeCount > 0}
                    onChange={(event) => {
                      const val = event.currentTarget.value;
                      if (val === "buy" || val === "quote") {
                        onFieldChange("purchaseMode", val);
                      }
                    }}
                    className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate disabled:cursor-not-allowed disabled:bg-brand-papaya/30 disabled:opacity-75"
                  >
                    <option value="buy">Buy</option>
                    <option value="quote">Quote</option>
                  </select>
                  {activeSizeCount > 0 ? (
                    <span className="mt-1 block text-xs font-normal text-brand-chocolate/65">
                      Locked while {activeSizeCount} active{" "}
                      {activeSizeCount === 1 ? "size exists" : "sizes exist"}.
                    </span>
                  ) : null}
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-brand-chocolate">
                  Name
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={formValues.name}
                    onChange={(event) =>
                      onFieldChange("name", event.currentTarget.value)
                    }
                    className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
                  />
                </label>

                <label className="block text-sm font-medium text-brand-chocolate">
                  Slug
                  <input
                    type="text"
                    required
                    maxLength={200}
                    value={formValues.slug}
                    onChange={(event) =>
                      onFieldChange("slug", event.currentTarget.value)
                    }
                    className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 font-mono text-sm font-normal text-brand-chocolate"
                  />
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
                <label className="block text-sm font-medium text-brand-chocolate">
                  Product type
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={formValues.productType}
                    onChange={(event) =>
                      onFieldChange("productType", event.currentTarget.value)
                    }
                    className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 font-mono text-sm font-normal text-brand-chocolate"
                  />
                </label>

                <label className="block text-sm font-medium text-brand-chocolate">
                  Sort order
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    step={1}
                    required
                    value={formValues.sortOrder}
                    onChange={(event) =>
                      onFieldChange("sortOrder", event.currentTarget.value)
                    }
                    className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
                  />
                </label>
              </div>

              <label className="block text-sm font-medium text-brand-chocolate">
                Description
                <textarea
                  rows={4}
                  maxLength={2000}
                  value={formValues.description}
                  onChange={(event) =>
                    onFieldChange("description", event.currentTarget.value)
                  }
                  className="mt-1.5 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 py-2 text-sm font-normal text-brand-chocolate"
                />
              </label>

              <div className="grid gap-3 rounded-soft border border-brand-camel/35 bg-brand-papaya/20 p-4 sm:grid-cols-2">
                <label className="flex items-start gap-2.5 text-sm text-brand-chocolate">
                  <input
                    type="checkbox"
                    checked={formValues.active}
                    onChange={(event) =>
                      onFieldChange("active", event.currentTarget.checked)
                    }
                    className="mt-1 size-4 accent-brand-chocolate"
                  />
                  <span>
                    <strong className="block">Active on storefront</strong>
                    <span className="text-xs text-brand-chocolate/70">
                      Requires checklist items to be met.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-sm text-brand-chocolate">
                  <input
                    type="checkbox"
                    checked={formValues.compareAtEnabled}
                    onChange={(event) =>
                      onFieldChange(
                        "compareAtEnabled",
                        event.currentTarget.checked,
                      )
                    }
                    className="mt-1 size-4 accent-brand-chocolate"
                  />
                  <span>
                    <strong className="block">Show compare-at prices</strong>
                    <span className="text-xs text-brand-chocolate/70">
                      Requires every active size to have a compare-at price.
                    </span>
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-11 rounded-soft bg-brand-chocolate px-6 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {saving ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={onRetry}
                  className="min-h-11 rounded-soft border border-brand-camel/70 px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/40 disabled:opacity-60"
                >
                  Reload latest
                </button>
              </div>
            </form>
          ) : (
            <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-brand-chocolate/60">
                  Category
                </dt>
                <dd className="mt-1">{product.category.name}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-brand-chocolate/60">
                  Product type
                </dt>
                <dd className="mt-1 font-mono text-xs">
                  {product.productType}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-brand-chocolate/60">
                  Sort order
                </dt>
                <dd className="mt-1">{product.sortOrder}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-brand-chocolate/60">
                  Compare-at prices
                </dt>
                <dd className="mt-1">
                  {product.compareAtEnabled ? "Enabled" : "Disabled"}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs font-semibold uppercase tracking-wide text-brand-chocolate/60">
                  Description
                </dt>
                <dd className="mt-1 whitespace-pre-line text-brand-chocolate/80">
                  {product.description || "No description"}
                </dd>
              </div>
            </dl>
          )}
        </section>

        <aside className="space-y-4">
          <section className="rounded-panel border border-brand-camel/40 bg-brand-papaya/25 p-5">
            <h2 className="font-display text-xl text-brand-chocolate">
              Activation checklist
            </h2>
            <ul className="mt-3 space-y-2 text-sm">
              {checklist.items.map((item) => (
                <li key={item.id} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className={
                      item.met
                        ? "font-bold text-brand-chocolate"
                        : "text-brand-chocolate/45"
                    }
                  >
                    {item.met ? "✓" : "○"}
                  </span>
                  <span className="text-brand-chocolate/85">
                    {item.label}
                    <span className="sr-only">
                      {item.met ? " (met)" : " (missing)"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-panel border border-brand-camel/35 bg-brand-white p-5 text-xs leading-5 text-brand-chocolate/75">
            <p className="font-semibold text-brand-chocolate">
              Optimistic concurrency
            </p>
            <p className="mt-1">
              Saves include <code>expectedUpdatedAt</code>. If another edit
              happened first, reload the latest version before saving again.
            </p>
          </section>
        </aside>
      </div>

      <AdminSizesEditor
        role={role}
        productId={product.id}
        purchaseMode={product.purchaseMode}
        compareAtEnabled={product.compareAtEnabled}
        sizes={product.sizes}
        onSizeCreated={onSizeCreated ?? (() => undefined)}
        onSizeUpdated={onSizeUpdated ?? (() => undefined)}
        onReload={onRetry}
      />
    </div>
  );
}
