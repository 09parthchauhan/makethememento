"use client";

import {
  useCallback,
  useEffect,
  useMemo,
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
  type AdminTemplate,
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
import {
  buildActivationChecklist,
  normalizeDescription,
  parseRequiredInteger,
  type FieldConflict,
} from "./admin-format";
import { AdminGalleryManager } from "./admin-gallery-manager";
import { AdminSizesEditor } from "./admin-sizes-editor";
import { AdminTemplatesEditor } from "./admin-templates-editor";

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

export type ProductDetailSnapshot = {
  categoryId: string;
  name: string;
  slug: string;
  description: string;
  productType: string;
  purchaseMode: PurchaseMode;
  sortOrder: number;
  active: boolean;
  compareAtEnabled: boolean;
  updatedAt: string;
};

export type ProductDetailDraft = {
  baseUpdatedAt: string;
  baseSnapshot: ProductDetailSnapshot;
  values: ProductDetailFormValues;
};

export function canMutateProduct(role: "admin" | "staff"): boolean {
  return role === "admin";
}

export function requiresSlugChangeConfirmation(
  product: Pick<AdminProductDetail, "active" | "slug">,
  nextSlug: string,
): boolean {
  return product.active && nextSlug.trim() !== product.slug;
}

function toSnapshot(product: AdminProductDetail): ProductDetailSnapshot {
  return {
    categoryId: product.category.id,
    name: product.name,
    slug: product.slug,
    description: product.description,
    productType: product.productType,
    purchaseMode: product.purchaseMode,
    sortOrder: product.sortOrder,
    active: product.active,
    compareAtEnabled: product.compareAtEnabled,
    updatedAt: product.updatedAt,
  };
}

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

export function productToDraft(
  product: AdminProductDetail,
): ProductDetailDraft {
  return {
    baseUpdatedAt: product.updatedAt,
    baseSnapshot: toSnapshot(product),
    values: toFormValues(product),
  };
}

export function detectProductConflicts(
  draft: ProductDetailDraft,
  latest: AdminProductDetail,
): FieldConflict[] {
  const conflicts: FieldConflict[] = [];
  const prev = draft.baseSnapshot;
  const check = (
    field: string,
    localStr: string,
    prevStr: string,
    serverStr: string,
  ) => {
    if (
      localStr !== prevStr &&
      serverStr !== prevStr &&
      localStr !== serverStr
    ) {
      conflicts.push({ field, localValue: localStr, serverValue: serverStr });
    }
  };
  check(
    "Category",
    draft.values.categoryId,
    prev.categoryId,
    latest.category.id,
  );
  check("Name", draft.values.name, prev.name, latest.name);
  check("Slug", draft.values.slug.trim(), prev.slug, latest.slug);
  check(
    "Description",
    normalizeDescription(draft.values.description),
    prev.description,
    latest.description,
  );
  check(
    "Product type",
    draft.values.productType.trim(),
    prev.productType,
    latest.productType,
  );
  check(
    "Purchase mode",
    draft.values.purchaseMode,
    prev.purchaseMode,
    latest.purchaseMode,
  );
  check(
    "Sort order",
    draft.values.sortOrder.trim(),
    String(prev.sortOrder),
    String(latest.sortOrder),
  );
  check(
    "Active",
    draft.values.active ? "Active" : "Inactive",
    prev.active ? "Active" : "Inactive",
    latest.active ? "Active" : "Inactive",
  );
  check(
    "Compare-at prices",
    draft.values.compareAtEnabled ? "Enabled" : "Disabled",
    prev.compareAtEnabled ? "Enabled" : "Disabled",
    latest.compareAtEnabled ? "Enabled" : "Disabled",
  );
  return conflicts;
}

/**
 * Refreshes untouched fields, baseSnapshot, and baseUpdatedAt from the latest
 * server product while preserving every field the user edited locally.
 */
export function applyProductReload(
  draft: ProductDetailDraft,
  latest: AdminProductDetail,
): ProductDetailDraft {
  const prev = draft.baseSnapshot;
  const nextValues: ProductDetailFormValues = {
    categoryId:
      draft.values.categoryId !== prev.categoryId
        ? draft.values.categoryId
        : latest.category.id,
    name: draft.values.name !== prev.name ? draft.values.name : latest.name,
    slug: draft.values.slug !== prev.slug ? draft.values.slug : latest.slug,
    description:
      normalizeDescription(draft.values.description) !== prev.description
        ? draft.values.description
        : latest.description,
    productType:
      draft.values.productType !== prev.productType
        ? draft.values.productType
        : latest.productType,
    purchaseMode:
      draft.values.purchaseMode !== prev.purchaseMode
        ? draft.values.purchaseMode
        : latest.purchaseMode,
    sortOrder:
      draft.values.sortOrder.trim() !== String(prev.sortOrder)
        ? draft.values.sortOrder
        : String(latest.sortOrder),
    active:
      draft.values.active !== prev.active ? draft.values.active : latest.active,
    compareAtEnabled:
      draft.values.compareAtEnabled !== prev.compareAtEnabled
        ? draft.values.compareAtEnabled
        : latest.compareAtEnabled,
  };
  return {
    baseUpdatedAt: latest.updatedAt,
    baseSnapshot: toSnapshot(latest),
    values: nextValues,
  };
}

type PatchComparableProduct = {
  categoryId?: string;
  category?: { id: string };
  name: string;
  slug: string;
  description: string;
  productType: string;
  purchaseMode: PurchaseMode;
  sortOrder: number;
  active: boolean;
  compareAtEnabled: boolean;
  updatedAt: string;
};

/**
 * Computes the minimal PATCH payload by comparing current form values against
 * the draft's baseSnapshot — never sending untouched stale fields or imageKeys.
 */
export function buildProductPatchChanges(
  base: PatchComparableProduct,
  formValues: ProductDetailFormValues,
  sortOrderNum: number,
  expectedUpdatedAt: string = base.updatedAt,
): Record<string, unknown> {
  const baseCategoryId = base.categoryId ?? base.category?.id;
  const normalizedDesc = normalizeDescription(formValues.description);
  const changes: Record<string, unknown> = { expectedUpdatedAt };
  if (formValues.categoryId !== baseCategoryId) {
    changes.categoryId = formValues.categoryId;
  }
  if (formValues.name !== base.name) changes.name = formValues.name;
  if (formValues.slug.trim() !== base.slug) {
    changes.slug = formValues.slug.trim();
  }
  if (normalizedDesc !== base.description) {
    changes.description = normalizedDesc;
  }
  if (formValues.productType.trim() !== base.productType) {
    changes.productType = formValues.productType.trim();
  }
  if (formValues.purchaseMode !== base.purchaseMode) {
    changes.purchaseMode = formValues.purchaseMode;
  }
  if (sortOrderNum !== base.sortOrder) changes.sortOrder = sortOrderNum;
  if (formValues.active !== base.active) changes.active = formValues.active;
  if (formValues.compareAtEnabled !== base.compareAtEnabled) {
    changes.compareAtEnabled = formValues.compareAtEnabled;
  }
  return changes;
}

export function hasNonGalleryProductChanges(
  base: ProductDetailSnapshot,
  latest: AdminProductDetail,
): boolean {
  return (
    latest.category.id !== base.categoryId ||
    latest.name !== base.name ||
    latest.slug !== base.slug ||
    latest.description !== base.description ||
    latest.productType !== base.productType ||
    latest.purchaseMode !== base.purchaseMode ||
    latest.sortOrder !== base.sortOrder ||
    latest.active !== base.active ||
    latest.compareAtEnabled !== base.compareAtEnabled
  );
}

const STALE_PRODUCT_NOTICE =
  "This record was updated elsewhere. Reload the latest version and try again.";

/**
 * Syncs authoritative gallery fields and updatedAt returned by a gallery
 * mutation without overwriting unrelated form fields being edited.
 */
export function mergeGalleryProductUpdate(
  current: AdminProductDetail,
  updated: AdminProductDetail,
): AdminProductDetail {
  return {
    ...current,
    imageKeys: updated.imageKeys,
    images: updated.images,
    updatedAt: updated.updatedAt,
  };
}

export function AdminProductDetailPage({
  role,
  productId,
}: {
  role: "admin" | "staff";
  productId: string;
}) {
  const [reloadState, setReloadState] = useState<{
    productId: string;
    count: number;
    target: "all" | "sizes";
  }>({ productId, count: 0, target: "all" });
  const reloadCount =
    reloadState.productId === productId ? reloadState.count : 0;
  const reloadTarget =
    reloadState.productId === productId ? reloadState.target : "all";
  const [result, setResult] = useState<{
    productId: string;
    state: Exclude<AdminProductDetailState, { kind: "loading" }>;
  } | null>(null);
  const [draftState, setDraftState] = useState<{
    productId: string;
    draft: ProductDetailDraft;
  } | null>(null);
  const draft =
    draftState && draftState.productId === productId ? draftState.draft : null;
  const draftRef = useRef<{
    productId: string;
    draft: ProductDetailDraft;
  } | null>(null);
  useEffect(() => {
    draftRef.current = draftState;
  }, [draftState]);
  const [conflictState, setConflictState] = useState<{
    productId: string;
    conflicts: FieldConflict[];
  }>({ productId, conflicts: [] });
  const fieldConflicts = useMemo(
    () =>
      conflictState.productId === productId ? conflictState.conflicts : [],
    [conflictState, productId],
  );
  const [confirmSlugState, setConfirmSlugState] = useState<{
    productId: string;
    open: boolean;
  }>({ productId, open: false });
  const confirmSlugChange =
    confirmSlugState.productId === productId && confirmSlugState.open;
  const [saving, setSaving] = useState(false);
  const [galleryBusy, setGalleryBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    productId: string;
    errorMessage: string | null;
    staleWrite: boolean;
    successMessage: string | null;
  }>({
    productId,
    errorMessage: null,
    staleWrite: false,
    successMessage: null,
  });
  const errorMessage =
    feedback.productId === productId ? feedback.errorMessage : null;
  const staleWrite = feedback.productId === productId && feedback.staleWrite;
  const successMessage =
    feedback.productId === productId ? feedback.successMessage : null;
  const activeReqRef = useRef(0);

  const setDraft = useCallback(
    (
      updater:
        | ProductDetailDraft
        | ((prev: ProductDetailDraft | null) => ProductDetailDraft | null),
    ) => {
      setDraftState((prev) => {
        const current =
          prev && prev.productId === productId ? prev.draft : null;
        const next = typeof updater === "function" ? updater(current) : updater;
        const wrapped = next ? { productId, draft: next } : null;
        draftRef.current = wrapped;
        return wrapped;
      });
    },
    [productId],
  );

  const setFieldConflicts = useCallback(
    (conflicts: FieldConflict[]) => {
      setConflictState({ productId, conflicts });
    },
    [productId],
  );

  const setConfirmSlugChange = useCallback(
    (open: boolean) => {
      setConfirmSlugState({ productId, open });
    },
    [productId],
  );

  const setErrorMessage = useCallback(
    (message: string | null) => {
      setFeedback((prev) => ({
        productId,
        errorMessage: message,
        staleWrite: prev.productId === productId ? prev.staleWrite : false,
        successMessage:
          prev.productId === productId ? prev.successMessage : null,
      }));
    },
    [productId],
  );

  const setStaleWrite = useCallback(
    (value: boolean) => {
      setFeedback((prev) => ({
        productId,
        errorMessage: prev.productId === productId ? prev.errorMessage : null,
        staleWrite: value,
        successMessage:
          prev.productId === productId ? prev.successMessage : null,
      }));
    },
    [productId],
  );

  const setSuccessMessage = useCallback(
    (message: string | null) => {
      setFeedback((prev) => ({
        productId,
        errorMessage: prev.productId === productId ? prev.errorMessage : null,
        staleWrite: prev.productId === productId ? prev.staleWrite : false,
        successMessage: message,
      }));
    },
    [productId],
  );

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
        setResult((current) =>
          current &&
          current.productId === productId &&
          current.state.kind === "loaded"
            ? current
            : {
                productId,
                state:
                  prodRes.error.code === "not_found"
                    ? { kind: "not_found" }
                    : { kind: "error", message: prodRes.error.message },
              },
        );
        if (prodRes.error.code !== "not_found") {
          setErrorMessage(prodRes.error.message);
        }
        return;
      }
      if (!catRes.ok) {
        if (catRes.aborted) return;
        setResult((current) =>
          current &&
          current.productId === productId &&
          current.state.kind === "loaded"
            ? current
            : {
                productId,
                state: { kind: "error", message: catRes.error.message },
              },
        );
        setErrorMessage(catRes.error.message);
        return;
      }
      if (reloadTarget === "sizes") {
        // Refresh ONLY sizes so a size-level reload never silently rebases the
        // product form's snapshot/updatedAt or hides a product 409 conflict.
        setResult((current) => {
          if (
            !current ||
            current.productId !== productId ||
            current.state.kind !== "loaded"
          ) {
            return {
              productId,
              state: {
                kind: "loaded",
                product: prodRes.data,
                categories: catRes.data,
              },
            };
          }
          return {
            productId: current.productId,
            state: {
              ...current.state,
              product: {
                ...current.state.product,
                sizes: prodRes.data.sizes,
              },
            },
          };
        });
        return;
      }
      setResult({
        productId,
        state: {
          kind: "loaded",
          product: prodRes.data,
          categories: catRes.data,
        },
      });
      setDraft((prev) => {
        if (prev && reloadCount > 0) {
          const found = detectProductConflicts(prev, prodRes.data);
          if (found.length > 0) {
            setFieldConflicts(found);
          }
          return applyProductReload(prev, prodRes.data);
        }
        setFieldConflicts([]);
        return productToDraft(prodRes.data);
      });
    });

    return () => controller.abort();
  }, [
    productId,
    reloadCount,
    reloadTarget,
    setDraft,
    setErrorMessage,
    setFieldConflicts,
  ]);

  const handleRetry = useCallback(() => {
    setFeedback({
      productId,
      errorMessage: null,
      staleWrite: false,
      successMessage: null,
    });
    setReloadState((prev) => ({
      productId,
      count: prev.productId === productId ? prev.count + 1 : 1,
      target: "all",
    }));
  }, [productId]);

  const handleReloadPreserveBanners = useCallback(() => {
    setReloadState((prev) => ({
      productId,
      count: prev.productId === productId ? prev.count + 1 : 1,
      target: "sizes",
    }));
  }, [productId]);

  const handleFieldChange = useCallback(
    <K extends keyof ProductDetailFormValues>(
      field: K,
      value: ProductDetailFormValues[K],
    ) => {
      if (field === "slug") setConfirmSlugChange(false);
      setDraft((prev) =>
        prev ? { ...prev, values: { ...prev.values, [field]: value } } : prev,
      );
    },
    [setConfirmSlugChange, setDraft],
  );

  const executeSave = useCallback(
    async (allowOverwrite = false) => {
      if (
        !canMutateProduct(role) ||
        galleryBusy ||
        saving ||
        !result ||
        result.productId !== productId ||
        result.state.kind !== "loaded" ||
        !draft
      ) {
        return;
      }

      if (fieldConflicts.length > 0 && !allowOverwrite) {
        setErrorMessage(
          "Resolve concurrent field conflicts and confirm overwrite before saving.",
        );
        return;
      }

      const current = result.state.product;
      const sortOrderResult = parseRequiredInteger(
        draft.values.sortOrder,
        "Sort order",
        0,
        10000,
      );
      if (!sortOrderResult.ok) {
        setErrorMessage(sortOrderResult.message);
        setStaleWrite(false);
        return;
      }
      const sortOrderNum = sortOrderResult.value;

      const changes = buildProductPatchChanges(
        draft.baseSnapshot,
        draft.values,
        sortOrderNum,
        draft.baseUpdatedAt,
      );

      if (Object.keys(changes).length === 1) {
        setConfirmSlugChange(false);
        setFieldConflicts([]);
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
      setConfirmSlugChange(false);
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
        productId,
        state: {
          kind: "loaded",
          product: res.data,
          categories: result.state.categories,
        },
      });
      setFieldConflicts([]);
      setDraft(productToDraft(res.data));
      setSuccessMessage(`Saved "${res.data.name}".`);
    },
    [
      role,
      galleryBusy,
      saving,
      result,
      productId,
      draft,
      fieldConflicts,
      setConfirmSlugChange,
      setDraft,
      setErrorMessage,
      setFieldConflicts,
      setStaleWrite,
      setSuccessMessage,
    ],
  );

  const handleConfirmOverwrite = useCallback(() => {
    void executeSave(true);
  }, [executeSave]);

  const handleSubmit = useCallback(() => {
    if (
      !canMutateProduct(role) ||
      galleryBusy ||
      !result ||
      result.productId !== productId ||
      result.state.kind !== "loaded" ||
      !draft
    ) {
      return;
    }
    if (
      requiresSlugChangeConfirmation(result.state.product, draft.values.slug)
    ) {
      setConfirmSlugChange(true);
      setErrorMessage(null);
      return;
    }
    void executeSave();
  }, [
    role,
    galleryBusy,
    result,
    productId,
    draft,
    executeSave,
    setConfirmSlugChange,
    setErrorMessage,
  ]);

  const handleCancelSlugChange = useCallback(() => {
    setConfirmSlugChange(false);
  }, [setConfirmSlugChange]);

  const handleProductUpdated = useCallback(
    (updated: AdminProductDetail) => {
      const latestDraft =
        draftRef.current && draftRef.current.productId === productId
          ? draftRef.current.draft
          : null;
      const nonGalleryChanged = latestDraft
        ? hasNonGalleryProductChanges(latestDraft.baseSnapshot, updated)
        : false;
      setResult((current) => {
        if (
          !current ||
          current.productId !== productId ||
          current.state.kind !== "loaded"
        ) {
          return current;
        }
        return {
          productId: current.productId,
          state: {
            kind: "loaded",
            // When non-gallery fields changed remotely, adopt the full latest
            // product so slug confirmation sees fresh active/slug values.
            product: nonGalleryChanged
              ? updated
              : mergeGalleryProductUpdate(current.state.product, updated),
            categories: current.state.categories,
          },
        };
      });
      if (nonGalleryChanged) {
        setDraft((prev) => {
          if (prev) {
            const found = detectProductConflicts(prev, updated);
            if (found.length > 0) setFieldConflicts(found);
            return applyProductReload(prev, updated);
          }
          return productToDraft(updated);
        });
        setErrorMessage(STALE_PRODUCT_NOTICE);
        setStaleWrite(true);
        return;
      }
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              baseUpdatedAt: updated.updatedAt,
              baseSnapshot: {
                ...prev.baseSnapshot,
                updatedAt: updated.updatedAt,
              },
            }
          : prev,
      );
    },
    [productId, setDraft, setErrorMessage, setFieldConflicts, setStaleWrite],
  );

  const handleSizeCreated = useCallback(
    (size: AdminSize) => {
      setResult((current) => {
        if (
          !current ||
          current.productId !== productId ||
          current.state.kind !== "loaded"
        ) {
          return current;
        }
        return {
          productId: current.productId,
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
    [productId],
  );

  const handleSizeUpdated = useCallback(
    (size: AdminSize) => {
      setResult((current) => {
        if (
          !current ||
          current.productId !== productId ||
          current.state.kind !== "loaded"
        ) {
          return current;
        }
        return {
          productId: current.productId,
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
    [productId],
  );

  const handleTemplateCreated = useCallback(
    (template: AdminTemplate) => {
      setResult((current) => {
        if (
          !current ||
          current.productId !== productId ||
          current.state.kind !== "loaded"
        ) {
          return current;
        }
        return {
          productId: current.productId,
          state: {
            ...current.state,
            product: {
              ...current.state.product,
              templates: [...current.state.product.templates, template].sort(
                (a, b) => a.sortOrder - b.sortOrder,
              ),
            },
          },
        };
      });
    },
    [productId],
  );

  const handleTemplateUpdated = useCallback(
    (template: AdminTemplate) => {
      setResult((current) => {
        if (
          !current ||
          current.productId !== productId ||
          current.state.kind !== "loaded"
        ) {
          return current;
        }
        return {
          productId: current.productId,
          state: {
            ...current.state,
            product: {
              ...current.state.product,
              templates: current.state.product.templates
                .map((item) => (item.id === template.id ? template : item))
                .sort((a, b) => a.sortOrder - b.sortOrder),
            },
          },
        };
      });
    },
    [productId],
  );

  const viewState: AdminProductDetailState =
    result && result.productId === productId
      ? result.state
      : { kind: "loading" };

  return (
    <AdminProductDetailContent
      role={role}
      state={viewState}
      formValues={draft?.values ?? null}
      fieldConflicts={fieldConflicts}
      confirmSlugChange={confirmSlugChange}
      saving={saving}
      galleryBusy={galleryBusy}
      errorMessage={errorMessage}
      staleWrite={staleWrite}
      successMessage={successMessage}
      onRetry={handleRetry}
      onReloadSizes={handleReloadPreserveBanners}
      onFieldChange={handleFieldChange}
      onSubmit={handleSubmit}
      onConfirmOverwrite={handleConfirmOverwrite}
      onConfirmSlugChange={() => void executeSave(false)}
      onCancelSlugChange={handleCancelSlugChange}
      onProductUpdated={handleProductUpdated}
      onGalleryBusyChange={setGalleryBusy}
      onSizeCreated={handleSizeCreated}
      onSizeUpdated={handleSizeUpdated}
      onTemplateCreated={handleTemplateCreated}
      onTemplateUpdated={handleTemplateUpdated}
    />
  );
}

export function AdminProductDetailContent({
  role,
  state,
  formValues,
  fieldConflicts = [],
  confirmSlugChange = false,
  saving,
  galleryBusy = false,
  errorMessage,
  staleWrite,
  successMessage,
  onRetry,
  onReloadSizes,
  onFieldChange,
  onSubmit,
  onConfirmOverwrite,
  onConfirmSlugChange,
  onCancelSlugChange,
  onProductUpdated,
  onGalleryBusyChange,
  onSizeCreated,
  onSizeUpdated,
  onTemplateCreated,
  onTemplateUpdated,
}: {
  role: "admin" | "staff";
  state: AdminProductDetailState;
  formValues: ProductDetailFormValues | null;
  fieldConflicts?: FieldConflict[];
  confirmSlugChange?: boolean;
  saving: boolean;
  galleryBusy?: boolean;
  errorMessage: string | null;
  staleWrite: boolean;
  successMessage: string | null;
  onRetry: () => void;
  onReloadSizes?: () => void;
  onFieldChange: <K extends keyof ProductDetailFormValues>(
    field: K,
    value: ProductDetailFormValues[K],
  ) => void;
  onSubmit: () => void;
  onConfirmOverwrite?: () => void;
  onConfirmSlugChange?: () => void;
  onCancelSlugChange?: () => void;
  onProductUpdated?: (product: AdminProductDetail) => void;
  onGalleryBusyChange?: (busy: boolean) => void;
  onSizeCreated?: (size: AdminSize) => void;
  onSizeUpdated?: (size: AdminSize) => void;
  onTemplateCreated?: (template: AdminTemplate) => void;
  onTemplateUpdated?: (template: AdminTemplate) => void;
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
    categoryActive: selectedCategory?.active === true,
    imageCount: product.images.length,
    activeSizeCount,
  });
  const missingChecklistItems = checklist.items.filter((item) => !item.met);
  const activateDisabled = !formValues?.active && !checklist.canActivate;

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
              {product.active ? "Active" : "Inactive"}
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
                    disabled={activateDisabled}
                    onChange={(event) =>
                      onFieldChange("active", event.currentTarget.checked)
                    }
                    className="mt-1 size-4 accent-brand-chocolate disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <span>
                    <strong className="block">Active on storefront</strong>
                    <span className="text-xs text-brand-chocolate/70">
                      {activateDisabled
                        ? `Activation disabled until: ${missingChecklistItems.map((i) => i.label.toLowerCase()).join(", ")}.`
                        : "Requires checklist items to be met."}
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

              {fieldConflicts.length > 0 ? (
                <div
                  role="alert"
                  className="space-y-2 rounded-soft border border-red-900/35 bg-red-50 p-4 text-xs leading-5 text-red-950"
                >
                  <p className="font-semibold">
                    Concurrent edits conflict on these fields. Save is blocked
                    until you confirm overwriting the server values:
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {fieldConflicts.map((c) => (
                      <li key={c.field}>
                        <span className="font-medium">{c.field}:</span> yours
                        &quot;{c.localValue}&quot; vs server &quot;
                        {c.serverValue}&quot;
                      </li>
                    ))}
                  </ul>
                  {onConfirmOverwrite ? (
                    <button
                      type="button"
                      disabled={saving || galleryBusy}
                      onClick={onConfirmOverwrite}
                      className="min-h-9 rounded-soft border border-red-900/60 bg-white px-3 text-xs font-semibold text-red-950 hover:bg-red-100/60 disabled:opacity-60"
                    >
                      Confirm overwrite
                    </button>
                  ) : null}
                </div>
              ) : null}

              {confirmSlugChange ? (
                <div
                  role="group"
                  aria-label="Confirm public URL slug change"
                  className="flex flex-col gap-3 rounded-soft border border-amber-700/40 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p>
                    Changing the slug of an active product changes its public
                    URL from <code>{product.slug}</code> to{" "}
                    <code>{formValues.slug.trim()}</code>.
                  </p>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => onConfirmSlugChange?.()}
                      className="min-h-10 rounded-soft bg-brand-chocolate px-4 text-xs font-semibold text-brand-white hover:bg-[#74421f] disabled:opacity-60"
                    >
                      Confirm slug change
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => onCancelSlugChange?.()}
                      className="min-h-10 rounded-soft border border-brand-camel/70 bg-white px-4 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/40 disabled:opacity-60"
                    >
                      Cancel slug change
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={saving || galleryBusy}
                  className="min-h-11 rounded-soft bg-brand-chocolate px-6 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {saving
                    ? "Saving…"
                    : galleryBusy
                      ? "Gallery update in progress…"
                      : "Save changes"}
                </button>
                <button
                  type="button"
                  disabled={saving || galleryBusy}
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

      <AdminGalleryManager
        role={role}
        product={product}
        disabled={saving}
        onProductUpdated={onProductUpdated ?? (() => undefined)}
        onBusyChange={onGalleryBusyChange}
        onReload={onRetry}
      />

      <AdminSizesEditor
        role={role}
        productId={product.id}
        purchaseMode={product.purchaseMode}
        compareAtEnabled={product.compareAtEnabled}
        sizes={product.sizes}
        onSizeCreated={onSizeCreated ?? (() => undefined)}
        onSizeUpdated={onSizeUpdated ?? (() => undefined)}
        onReload={onReloadSizes ?? onRetry}
      />

      <AdminTemplatesEditor
        role={role}
        productId={product.id}
        purchaseMode={product.purchaseMode}
        sizes={product.sizes}
        templates={product.templates}
        onTemplateCreated={onTemplateCreated ?? (() => undefined)}
        onTemplateUpdated={onTemplateUpdated ?? (() => undefined)}
        onReload={onRetry}
      />
    </div>
  );
}
