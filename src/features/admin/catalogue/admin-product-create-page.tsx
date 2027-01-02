"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  adminProductCreateSchema,
  type AdminCategory,
  type PurchaseMode,
} from "@/server/validators/catalog";

import { AdminErrorBanner, AdminLoadingState } from "../admin-feedback";
import { createAdminProduct, listAdminCategories } from "./admin-api-client";
import {
  normalizeDescription,
  parseRequiredInteger,
  slugifyProductName,
} from "./admin-format";

export type ProductCreateFormValues = {
  categoryId: string;
  name: string;
  slug: string;
  description: string;
  productType: string;
  purchaseMode: PurchaseMode;
  sortOrder: string;
};

export type CategoriesLoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "loaded"; categories: AdminCategory[] };

export function AdminProductCreatePage({ role }: { role: "admin" | "staff" }) {
  const router = useRouter();
  const [reloadCount, setReloadCount] = useState(0);
  const [catResult, setCatResult] = useState<{
    key: number;
    state: Exclude<CategoriesLoadState, { kind: "loading" }>;
  } | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const [values, setValues] = useState<ProductCreateFormValues>({
    categoryId: "",
    name: "",
    slug: "",
    description: "",
    productType: "",
    purchaseMode: "buy",
    sortOrder: "0",
  });
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (role !== "admin") return;
    const controller = new AbortController();
    void listAdminCategories({ signal: controller.signal }).then((res) => {
      if (controller.signal.aborted) return;
      if (!res.ok) {
        if (res.aborted) return;
        setCatResult({
          key: reloadCount,
          state: { kind: "error", message: res.error.message },
        });
        return;
      }
      setCatResult({
        key: reloadCount,
        state: { kind: "loaded", categories: res.data },
      });
      setValues((prev) =>
        prev.categoryId || !res.data[0]
          ? prev
          : { ...prev, categoryId: res.data[0].id },
      );
    });
    return () => controller.abort();
  }, [role, reloadCount]);

  const handleFieldChange = useCallback(
    <K extends keyof ProductCreateFormValues>(
      field: K,
      value: ProductCreateFormValues[K],
    ) => {
      if (field === "slug") setSlugTouched(true);
      setValues((prev) => {
        const next = { ...prev, [field]: value };
        if (field === "name" && !slugTouched && typeof value === "string") {
          next.slug = slugifyProductName(value);
        }
        return next;
      });
    },
    [slugTouched],
  );

  const handleRetryCategories = useCallback(() => {
    setReloadCount((count) => count + 1);
  }, []);

  const handleSubmit = useCallback(async () => {
    if (role !== "admin") return;
    const sortOrderResult = parseRequiredInteger(
      values.sortOrder,
      "Sort order",
      0,
      10000,
    );
    if (!sortOrderResult.ok) {
      setErrorMessage(sortOrderResult.message);
      return;
    }
    const sortOrderNum = sortOrderResult.value;

    const parsed = adminProductCreateSchema.safeParse({
      categoryId: values.categoryId,
      slug: values.slug.trim(),
      name: values.name,
      description: normalizeDescription(values.description),
      productType: values.productType.trim(),
      purchaseMode: values.purchaseMode,
      sortOrder: sortOrderNum,
    });
    if (!parsed.success) {
      setErrorMessage(
        "Please check all required fields (lowercase hyphenated slug, productType matching a-z/0-9/_/-, valid category, and no < or > characters).",
      );
      return;
    }

    setSaving(true);
    setErrorMessage(null);
    const res = await createAdminProduct(parsed.data);
    setSaving(false);

    if (!res.ok) {
      if (res.aborted) return;
      setErrorMessage(res.error.message);
      return;
    }

    router.push(`/admin/products/${res.data.id}`);
  }, [role, values, router]);

  const categoriesState: CategoriesLoadState =
    catResult && catResult.key === reloadCount
      ? catResult.state
      : { kind: "loading" };

  return (
    <AdminProductCreateContent
      role={role}
      categoriesState={categoriesState}
      values={values}
      saving={saving}
      errorMessage={errorMessage}
      onFieldChange={handleFieldChange}
      onRetryCategories={handleRetryCategories}
      onSubmit={handleSubmit}
    />
  );
}

export function AdminProductCreateContent({
  role,
  categoriesState,
  values,
  saving,
  errorMessage,
  onFieldChange,
  onRetryCategories,
  onSubmit,
}: {
  role: "admin" | "staff";
  categoriesState: CategoriesLoadState;
  values: ProductCreateFormValues;
  saving: boolean;
  errorMessage: string | null;
  onFieldChange: <K extends keyof ProductCreateFormValues>(
    field: K,
    value: ProductCreateFormValues[K],
  ) => void;
  onRetryCategories: () => void;
  onSubmit: () => void;
}) {
  if (role !== "admin") {
    return (
      <section role="alert" className="max-w-2xl space-y-4 py-8">
        <h1 className="font-display text-4xl text-brand-chocolate">
          Only admins can create products
        </h1>
        <p className="text-sm leading-6 text-brand-chocolate/75">
          Staff accounts have read-only access to the catalogue.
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

  return (
    <div className="max-w-3xl space-y-6">
      <Link
        href="/admin/products"
        className="inline-flex min-h-10 items-center text-sm font-semibold text-brand-chocolate underline underline-offset-4"
      >
        ← Back to products
      </Link>

      <header className="border-b border-brand-camel/35 pb-5">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Catalogue
        </p>
        <h1 className="mt-2 font-display text-4xl leading-tight text-brand-chocolate">
          New product
        </h1>
        <p className="mt-2 text-sm leading-6 text-brand-chocolate/75">
          Every new product is created inactive (<code>active: false</code>),
          with <code>compareAtEnabled: false</code> and no gallery images.
        </p>
      </header>

      {errorMessage ? <AdminErrorBanner message={errorMessage} /> : null}

      {categoriesState.kind === "loading" ? (
        <AdminLoadingState label="Loading categories…" />
      ) : categoriesState.kind === "error" ? (
        <AdminErrorBanner
          message={categoriesState.message}
          onRetry={onRetryCategories}
        />
      ) : (
        <form
          className="space-y-5 rounded-panel border border-brand-camel/45 bg-brand-white p-5 sm:p-7"
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="block text-sm font-medium text-brand-chocolate">
              Category
              <select
                required
                value={values.categoryId}
                onChange={(event) =>
                  onFieldChange("categoryId", event.currentTarget.value)
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
              >
                <option value="" disabled>
                  Select a category
                </option>
                {categoriesState.categories.map((cat) => (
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
                value={values.purchaseMode}
                onChange={(event) => {
                  const val = event.currentTarget.value;
                  if (val === "buy" || val === "quote") {
                    onFieldChange("purchaseMode", val);
                  }
                }}
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
              >
                <option value="buy">Buy (priced sizes &amp; checkout)</option>
                <option value="quote">Quote (requirement form only)</option>
              </select>
            </label>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <label className="block text-sm font-medium text-brand-chocolate">
              Name
              <input
                type="text"
                required
                maxLength={120}
                value={values.name}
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
                placeholder="classic-canvas"
                value={values.slug}
                onChange={(event) =>
                  onFieldChange("slug", event.currentTarget.value)
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 font-mono text-sm font-normal text-brand-chocolate"
              />
            </label>
          </div>

          <div className="grid gap-5 sm:grid-cols-[1fr_10rem]">
            <label className="block text-sm font-medium text-brand-chocolate">
              Product type
              <input
                type="text"
                required
                maxLength={40}
                placeholder="canvas"
                value={values.productType}
                onChange={(event) =>
                  onFieldChange("productType", event.currentTarget.value)
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 font-mono text-sm font-normal text-brand-chocolate"
              />
              <span className="mt-1 block text-xs font-normal text-brand-chocolate/65">
                Lowercase letters, digits, hyphens, or underscores (1–40 chars).
              </span>
            </label>

            <label className="block text-sm font-medium text-brand-chocolate">
              Sort order
              <input
                type="number"
                min={0}
                max={10000}
                step={1}
                required
                value={values.sortOrder}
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
              value={values.description}
              onChange={(event) =>
                onFieldChange("description", event.currentTarget.value)
              }
              className="mt-1.5 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 py-2 text-sm font-normal text-brand-chocolate"
            />
          </label>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 rounded-soft bg-brand-chocolate px-6 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:cursor-wait disabled:opacity-70"
            >
              {saving ? "Creating…" : "Create product"}
            </button>
            <Link
              href="/admin/products"
              className="inline-flex min-h-11 items-center rounded-soft border border-brand-camel/70 px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/40"
            >
              Cancel
            </Link>
          </div>
        </form>
      )}
    </div>
  );
}
