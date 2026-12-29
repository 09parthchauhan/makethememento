"use client";

import { useCallback, useMemo, useState, type FormEvent } from "react";

import {
  adminSizeCreateSchema,
  adminSizePatchSchema,
  type AdminSize,
  type PurchaseMode,
} from "@/server/validators/catalog";

import {
  AdminBadge,
  AdminErrorBanner,
  AdminSuccessBanner,
} from "../admin-feedback";
import { AdminTimestamp } from "../admin-timestamp";
import { createAdminSize, updateAdminSize } from "./admin-api-client";
import { formatUsdCents } from "./admin-format";
import {
  attributesEqual,
  computePreviewDiscount,
  formatCentsForInput,
  parseAttributesMap,
  parseDollarsToCents,
  parsePlainDecimal,
  type AttributeDraftRow,
} from "./admin-pricing";

export type SizeSnapshot = {
  label: string;
  widthIn: number;
  heightIn: number;
  priceUsdCents: number;
  compareAtPriceUsdCents: number | null;
  sortOrder: number;
  active: boolean;
  attributes: Record<string, string>;
};

export type SizeFormValues = {
  label: string;
  widthIn: string;
  heightIn: string;
  priceDollars: string;
  compareAtDollars: string;
  sortOrder: string;
  active: boolean;
  attributes: AttributeDraftRow[];
};

export type SizeEditDraft = {
  key: string;
  baseUpdatedAt: string | null;
  baseSnapshot: SizeSnapshot | null;
  values: SizeFormValues;
};

export function canMutateSizes(
  role: "admin" | "staff",
  purchaseMode: PurchaseMode,
): boolean {
  return role === "admin" && purchaseMode === "buy";
}

export function validateSizeDimensions(
  widthRaw: string,
  heightRaw: string,
):
  | { ok: true; widthIn: number; heightIn: number }
  | { ok: false; message: string } {
  if (widthRaw.trim() === "" || heightRaw.trim() === "") {
    return { ok: false, message: "Width and height are required." };
  }
  const widthIn = parsePlainDecimal(widthRaw);
  if (widthIn === null) {
    return {
      ok: false,
      message:
        "Width must be a plain positive decimal (0.01 to 9999.99, max 2 decimal places).",
    };
  }
  const heightIn = parsePlainDecimal(heightRaw);
  if (heightIn === null) {
    return {
      ok: false,
      message:
        "Height must be a plain positive decimal (0.01 to 9999.99, max 2 decimal places).",
    };
  }
  return { ok: true, widthIn, heightIn };
}

function sizeToSnapshot(size: AdminSize): SizeSnapshot {
  return {
    label: size.label,
    widthIn: size.widthIn,
    heightIn: size.heightIn,
    priceUsdCents: size.priceUsdCents,
    compareAtPriceUsdCents: size.compareAtPriceUsdCents,
    sortOrder: size.sortOrder,
    active: size.active,
    attributes: { ...size.attributes },
  };
}

function attributeRowsToComparable(
  rows: readonly AttributeDraftRow[],
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const row of rows) {
    const key = row.key.trim();
    const value = row.value.trim();
    if (key === "" && value === "") continue;
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }
    map[key] = value;
  }
  return map;
}

export function sizeToDraft(size: AdminSize): SizeEditDraft {
  return {
    key: size.id,
    baseUpdatedAt: size.updatedAt,
    baseSnapshot: sizeToSnapshot(size),
    values: sizeToForm(size),
  };
}

/**
 * Refreshes untouched fields, baseSnapshot, and baseUpdatedAt on each open
 * size draft from the latest server list while keeping every dirty field intact.
 */
export function applySizeReload(
  drafts: Record<string, SizeEditDraft>,
  latestSizes: readonly AdminSize[],
): Record<string, SizeEditDraft> {
  const byId = new Map(latestSizes.map((item) => [item.id, item]));
  let changed = false;
  const next: Record<string, SizeEditDraft> = {};

  for (const [key, draft] of Object.entries(drafts)) {
    const server = byId.get(key);
    if (!server || !draft.baseSnapshot) {
      next[key] = draft;
      continue;
    }
    if (draft.baseUpdatedAt === server.updatedAt) {
      next[key] = draft;
      continue;
    }
    changed = true;
    const prev = draft.baseSnapshot;
    const nextSnap = sizeToSnapshot(server);
    const nextValues: SizeFormValues = {
      label:
        draft.values.label !== prev.label ? draft.values.label : server.label,
      widthIn:
        draft.values.widthIn.trim() !== String(prev.widthIn)
          ? draft.values.widthIn
          : String(server.widthIn),
      heightIn:
        draft.values.heightIn.trim() !== String(prev.heightIn)
          ? draft.values.heightIn
          : String(server.heightIn),
      priceDollars:
        draft.values.priceDollars.trim() !==
        formatCentsForInput(prev.priceUsdCents)
          ? draft.values.priceDollars
          : formatCentsForInput(server.priceUsdCents),
      compareAtDollars:
        draft.values.compareAtDollars.trim() !==
        (prev.compareAtPriceUsdCents !== null
          ? formatCentsForInput(prev.compareAtPriceUsdCents)
          : "")
          ? draft.values.compareAtDollars
          : server.compareAtPriceUsdCents !== null
            ? formatCentsForInput(server.compareAtPriceUsdCents)
            : "",
      sortOrder:
        draft.values.sortOrder.trim() !== String(prev.sortOrder)
          ? draft.values.sortOrder
          : String(server.sortOrder),
      active:
        draft.values.active !== prev.active
          ? draft.values.active
          : server.active,
      attributes: !attributesEqual(
        attributeRowsToComparable(draft.values.attributes),
        prev.attributes,
      )
        ? draft.values.attributes
        : Object.entries(server.attributes).map(([k, v]) => ({
            key: k,
            value: v,
          })),
    };
    next[key] = {
      ...draft,
      baseUpdatedAt: server.updatedAt,
      baseSnapshot: nextSnap,
      values: nextValues,
    };
  }
  return changed ? next : drafts;
}

/**
 * Generates a minimal PATCH payload by comparing current draft values against
 * the draft's baseSnapshot — never sending untouched stale fields.
 */
export function buildSizePatchChanges(
  draft: SizeEditDraft,
  widthIn: number,
  heightIn: number,
  priceUsdCents: number,
  compareAtPriceUsdCents: number | null,
  sortOrder: number,
  attributes: Record<string, string>,
): Record<string, unknown> {
  const base = draft.baseSnapshot;
  const changes: Record<string, unknown> = {
    expectedUpdatedAt: draft.baseUpdatedAt,
  };
  if (!base) return changes;
  if (draft.values.label !== base.label) changes.label = draft.values.label;
  if (widthIn !== base.widthIn) changes.widthIn = widthIn;
  if (heightIn !== base.heightIn) changes.heightIn = heightIn;
  if (priceUsdCents !== base.priceUsdCents) {
    changes.priceUsdCents = priceUsdCents;
  }
  if (compareAtPriceUsdCents !== base.compareAtPriceUsdCents) {
    changes.compareAtPriceUsdCents = compareAtPriceUsdCents;
  }
  if (sortOrder !== base.sortOrder) changes.sortOrder = sortOrder;
  if (draft.values.active !== base.active) changes.active = draft.values.active;
  if (!attributesEqual(attributes, base.attributes)) {
    changes.attributes = attributes;
  }
  return changes;
}

function emptySizeForm(): SizeFormValues {
  return {
    label: "",
    widthIn: "",
    heightIn: "",
    priceDollars: "",
    compareAtDollars: "",
    sortOrder: "0",
    active: true,
    attributes: [],
  };
}

function sizeToForm(size: AdminSize): SizeFormValues {
  return {
    label: size.label,
    widthIn: String(size.widthIn),
    heightIn: String(size.heightIn),
    priceDollars: formatCentsForInput(size.priceUsdCents),
    compareAtDollars:
      size.compareAtPriceUsdCents !== null
        ? formatCentsForInput(size.compareAtPriceUsdCents)
        : "",
    sortOrder: String(size.sortOrder),
    active: size.active,
    attributes: Object.entries(size.attributes).map(([key, value]) => ({
      key,
      value,
    })),
  };
}

export function AdminSizesEditor({
  role,
  productId,
  purchaseMode,
  compareAtEnabled,
  sizes,
  onSizeCreated,
  onSizeUpdated,
  onReload,
}: {
  role: "admin" | "staff";
  productId: string;
  purchaseMode: PurchaseMode;
  compareAtEnabled: boolean;
  sizes: readonly AdminSize[];
  onSizeCreated: (size: AdminSize) => void;
  onSizeUpdated: (size: AdminSize) => void;
  onReload: () => void;
}) {
  const [rawDrafts, setDrafts] = useState<Record<string, SizeEditDraft>>({});
  // Derive synced drafts directly during render so refreshed server sizes
  // update untouched fields and updatedAt immediately without cascading effects.
  const drafts = useMemo(
    () => applySizeReload(rawDrafts, sizes),
    [rawDrafts, sizes],
  );
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [staleWriteErrors, setStaleWriteErrors] = useState<
    Record<string, string>
  >({});
  const [rowStaleWrite, setRowStaleWrite] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const clearFeedback = () => {
    setErrorMessage(null);
    setRowStaleWrite(false);
    setSuccessMessage(null);
  };

  const clearStaleFor = useCallback((key: string) => {
    setStaleWriteErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const handleStartCreate = useCallback(() => {
    setActiveKey("new");
    setDrafts((prev) => ({
      ...prev,
      new: {
        key: "new",
        baseUpdatedAt: null,
        baseSnapshot: null,
        values: emptySizeForm(),
      },
    }));
    clearStaleFor("new");
    clearFeedback();
  }, [clearStaleFor]);

  const handleStartEdit = useCallback(
    (size: AdminSize) => {
      setActiveKey(size.id);
      setDrafts((prev) => ({
        ...prev,
        [size.id]: prev[size.id] ?? sizeToDraft(size),
      }));
      clearStaleFor(size.id);
      clearFeedback();
    },
    [clearStaleFor],
  );

  const handleCancel = useCallback(() => {
    if (activeKey) {
      setDrafts((prev) => {
        if (!(activeKey in prev)) return prev;
        const next = { ...prev };
        delete next[activeKey];
        return next;
      });
      clearStaleFor(activeKey);
    }
    setActiveKey(null);
    setErrorMessage(null);
  }, [activeKey, clearStaleFor]);

  const handleFieldChange = useCallback(
    <K extends keyof SizeFormValues>(field: K, value: SizeFormValues[K]) => {
      if (!activeKey) return;
      setDrafts((prev) => {
        const synced = applySizeReload(prev, sizes);
        const current = synced[activeKey];
        if (!current) return synced;
        return {
          ...synced,
          [activeKey]: {
            ...current,
            values: { ...current.values, [field]: value },
          },
        };
      });
    },
    [activeKey, sizes],
  );

  const handleAttributeChange = useCallback(
    (index: number, part: "key" | "value", value: string) => {
      if (!activeKey) return;
      setDrafts((prev) => {
        const synced = applySizeReload(prev, sizes);
        const current = synced[activeKey];
        if (!current) return synced;
        return {
          ...synced,
          [activeKey]: {
            ...current,
            values: {
              ...current.values,
              attributes: current.values.attributes.map((row, i) =>
                i === index ? { ...row, [part]: value } : row,
              ),
            },
          },
        };
      });
    },
    [activeKey, sizes],
  );

  const handleAddAttribute = useCallback(() => {
    if (!activeKey) return;
    setDrafts((prev) => {
      const synced = applySizeReload(prev, sizes);
      const current = synced[activeKey];
      if (!current || current.values.attributes.length >= 8) return synced;
      return {
        ...synced,
        [activeKey]: {
          ...current,
          values: {
            ...current.values,
            attributes: [...current.values.attributes, { key: "", value: "" }],
          },
        },
      };
    });
  }, [activeKey, sizes]);

  const handleRemoveAttribute = useCallback(
    (index: number) => {
      if (!activeKey) return;
      setDrafts((prev) => {
        const synced = applySizeReload(prev, sizes);
        const current = synced[activeKey];
        if (!current) return synced;
        return {
          ...synced,
          [activeKey]: {
            ...current,
            values: {
              ...current.values,
              attributes: current.values.attributes.filter(
                (_, i) => i !== index,
              ),
            },
          },
        };
      });
    },
    [activeKey, sizes],
  );

  const handleSubmit = useCallback(async () => {
    const activeDraft = activeKey ? drafts[activeKey] : undefined;
    if (!canMutateSizes(role, purchaseMode) || !activeDraft) return;
    const formValues = activeDraft.values;

    const dims = validateSizeDimensions(
      formValues.widthIn,
      formValues.heightIn,
    );
    if (!dims.ok) {
      setErrorMessage(dims.message);
      return;
    }
    const { widthIn, heightIn } = dims;
    const sortOrder = Number(formValues.sortOrder);
    const priceUsdCents = parseDollarsToCents(formValues.priceDollars);
    const compareAtTrimmed = formValues.compareAtDollars.trim();
    const compareAtPriceUsdCents =
      compareAtTrimmed === "" ? null : parseDollarsToCents(compareAtTrimmed);

    if (priceUsdCents === null) {
      setErrorMessage(
        "Price must be a valid USD amount from 0.01 to 10000.00 (at most 2 decimals).",
      );
      return;
    }
    if (compareAtTrimmed !== "" && compareAtPriceUsdCents === null) {
      setErrorMessage(
        "Compare-at price must be a valid USD amount from 0.02 to 10000.00 (at most 2 decimals).",
      );
      return;
    }
    if (
      compareAtPriceUsdCents !== null &&
      compareAtPriceUsdCents <= priceUsdCents
    ) {
      setErrorMessage("Compare-at price must be strictly above the price.");
      return;
    }
    if (formValues.sortOrder.trim() === "" || !Number.isInteger(sortOrder)) {
      setErrorMessage("Sort order must be a whole number from 0 to 10000.");
      return;
    }

    const attrsResult = parseAttributesMap(formValues.attributes);
    if (!attrsResult.ok) {
      setErrorMessage(attrsResult.message);
      return;
    }

    if (activeDraft.key === "new") {
      const parsed = adminSizeCreateSchema.safeParse({
        label: formValues.label,
        widthIn,
        heightIn,
        priceUsdCents,
        compareAtPriceUsdCents,
        sortOrder,
        active: formValues.active,
        attributes: attrsResult.attributes,
      });
      if (!parsed.success) {
        setErrorMessage(
          "Please check label (1–120 chars, no < or >), dimensions (max 2 decimals), price, and attributes.",
        );
        return;
      }

      setSaving(true);
      clearFeedback();
      clearStaleFor("new");
      const res = await createAdminSize(productId, parsed.data);
      setSaving(false);

      if (!res.ok) {
        if (res.aborted) return;
        if (res.error.code === "stale_write") {
          setStaleWriteErrors((prev) => ({
            ...prev,
            new: res.error.message,
          }));
        } else {
          setErrorMessage(res.error.message);
        }
        return;
      }

      onSizeCreated(res.data);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next.new;
        return next;
      });
      clearStaleFor("new");
      setActiveKey(null);
      setSuccessMessage(`Created size "${res.data.label}".`);
      return;
    }

    const changes = buildSizePatchChanges(
      activeDraft,
      widthIn,
      heightIn,
      priceUsdCents,
      compareAtPriceUsdCents,
      sortOrder,
      attrsResult.attributes,
    );

    if (Object.keys(changes).length === 1) {
      setSuccessMessage("No changes to save.");
      setErrorMessage(null);
      return;
    }

    const parsed = adminSizePatchSchema.safeParse(changes);
    if (!parsed.success) {
      setErrorMessage("Please review the size fields and try again.");
      return;
    }

    setSaving(true);
    clearFeedback();
    clearStaleFor(activeDraft.key);
    const res = await updateAdminSize(productId, activeDraft.key, parsed.data);
    setSaving(false);

    if (!res.ok) {
      if (res.aborted) return;
      if (res.error.code === "stale_write") {
        setStaleWriteErrors((prev) => ({
          ...prev,
          [activeDraft.key]: res.error.message,
        }));
      } else {
        setErrorMessage(res.error.message);
      }
      return;
    }

    onSizeUpdated(res.data);
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[activeDraft.key];
      return next;
    });
    clearStaleFor(activeDraft.key);
    setActiveKey(null);
    setSuccessMessage(`Saved size "${res.data.label}".`);
  }, [
    role,
    purchaseMode,
    activeKey,
    drafts,
    productId,
    onSizeCreated,
    onSizeUpdated,
    clearStaleFor,
  ]);

  const handleToggleArchive = useCallback(
    async (size: AdminSize) => {
      if (!canMutateSizes(role, purchaseMode) || saving) return;
      const draft = drafts[size.id];
      const parsed = adminSizePatchSchema.safeParse({
        active: !size.active,
        expectedUpdatedAt: draft?.baseUpdatedAt ?? size.updatedAt,
      });
      if (!parsed.success) return;

      setSaving(true);
      clearFeedback();
      clearStaleFor(size.id);
      const res = await updateAdminSize(productId, size.id, parsed.data);
      setSaving(false);

      if (!res.ok) {
        if (res.aborted) return;
        if (res.error.code === "stale_write" && activeKey === size.id) {
          setStaleWriteErrors((prev) => ({
            ...prev,
            [size.id]: res.error.message,
          }));
        } else {
          setErrorMessage(res.error.message);
          setRowStaleWrite(res.error.code === "stale_write");
        }
        return;
      }

      onSizeUpdated(res.data);
      setDrafts((prev) => {
        if (!(size.id in prev)) return prev;
        const next = { ...prev };
        delete next[size.id];
        return next;
      });
      clearStaleFor(size.id);
      if (activeKey === size.id) setActiveKey(null);
      setSuccessMessage(
        res.data.active
          ? `Restored size "${res.data.label}".`
          : `Archived size "${res.data.label}".`,
      );
    },
    [
      role,
      purchaseMode,
      saving,
      drafts,
      productId,
      onSizeUpdated,
      activeKey,
      clearStaleFor,
    ],
  );

  const handleReloadSize = useCallback(() => {
    if (activeKey) clearStaleFor(activeKey);
    setErrorMessage(null);
    setRowStaleWrite(false);
    onReload();
  }, [activeKey, clearStaleFor, onReload]);

  const activeFormValues = activeKey
    ? (drafts[activeKey]?.values ?? null)
    : null;
  const activeStaleMessage = activeKey
    ? (staleWriteErrors[activeKey] ?? null)
    : null;

  return (
    <AdminSizesEditorContent
      role={role}
      purchaseMode={purchaseMode}
      compareAtEnabled={compareAtEnabled}
      sizes={sizes}
      editingKey={activeKey}
      formValues={activeFormValues}
      saving={saving}
      errorMessage={activeStaleMessage ?? errorMessage}
      staleWrite={activeStaleMessage !== null || rowStaleWrite}
      successMessage={successMessage}
      onStartCreate={handleStartCreate}
      onStartEdit={handleStartEdit}
      onCancel={handleCancel}
      onFieldChange={handleFieldChange}
      onAttributeChange={handleAttributeChange}
      onAddAttribute={handleAddAttribute}
      onRemoveAttribute={handleRemoveAttribute}
      onSubmit={handleSubmit}
      onToggleArchive={handleToggleArchive}
      onReload={handleReloadSize}
    />
  );
}

export function AdminSizesEditorContent({
  role,
  purchaseMode,
  compareAtEnabled,
  sizes,
  editingKey,
  formValues,
  saving,
  errorMessage,
  staleWrite,
  successMessage,
  onStartCreate,
  onStartEdit,
  onCancel,
  onFieldChange,
  onAttributeChange,
  onAddAttribute,
  onRemoveAttribute,
  onSubmit,
  onToggleArchive,
  onReload,
}: {
  role: "admin" | "staff";
  purchaseMode: PurchaseMode;
  compareAtEnabled: boolean;
  sizes: readonly AdminSize[];
  editingKey: string | null;
  formValues: SizeFormValues | null;
  saving: boolean;
  errorMessage: string | null;
  staleWrite: boolean;
  successMessage: string | null;
  onStartCreate: () => void;
  onStartEdit: (size: AdminSize) => void;
  onCancel: () => void;
  onFieldChange: <K extends keyof SizeFormValues>(
    field: K,
    value: SizeFormValues[K],
  ) => void;
  onAttributeChange: (
    index: number,
    part: "key" | "value",
    value: string,
  ) => void;
  onAddAttribute: () => void;
  onRemoveAttribute: (index: number) => void;
  onSubmit: () => void;
  onToggleArchive: (size: AdminSize) => void;
  onReload: () => void;
}) {
  const previewPrice = formValues
    ? parseDollarsToCents(formValues.priceDollars)
    : null;
  const previewCompareAt =
    formValues && formValues.compareAtDollars.trim() !== ""
      ? parseDollarsToCents(formValues.compareAtDollars)
      : null;
  const previewDiscount = computePreviewDiscount(
    previewPrice,
    previewCompareAt,
  );

  if (purchaseMode === "quote") {
    return (
      <section
        aria-label="Quote product pricing notice"
        className="rounded-panel border border-brand-camel/40 bg-brand-papaya/25 p-5 sm:p-6"
      >
        <p className="text-sm text-brand-chocolate/85">
          Quote product: no sizes or prices.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="sizes-heading"
      className="space-y-4 rounded-panel border border-brand-camel/40 bg-brand-white p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="sizes-heading"
            className="font-display text-2xl text-brand-chocolate"
          >
            Sizes &amp; pricing ({sizes.length})
          </h2>
          {compareAtEnabled ? (
            <p className="mt-1 text-xs text-brand-chocolate/70">
              Compare-at pricing is <strong>enabled</strong>: every active size
              must keep a compare-at price strictly above its price.
            </p>
          ) : null}
        </div>
        {role === "admin" ? (
          <button
            type="button"
            disabled={saving || editingKey === "new"}
            onClick={onStartCreate}
            className="min-h-10 rounded-soft bg-brand-chocolate px-4 text-xs font-semibold uppercase tracking-wide text-brand-white hover:bg-[#74421f] disabled:opacity-60"
          >
            Add size
          </button>
        ) : (
          <AdminBadge tone="neutral">Read-only</AdminBadge>
        )}
      </div>

      {successMessage ? <AdminSuccessBanner message={successMessage} /> : null}
      {errorMessage ? (
        <AdminErrorBanner
          message={errorMessage}
          onRetry={staleWrite ? onReload : undefined}
          retryLabel={staleWrite ? "Reload latest" : "Try again"}
        />
      ) : null}

      {role === "admin" && editingKey !== null && formValues ? (
        <form
          className="space-y-4 rounded-soft border border-brand-camel/45 bg-brand-papaya/20 p-4 sm:p-5"
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <h3 className="font-display text-xl text-brand-chocolate">
            {editingKey === "new" ? "New size" : "Edit size"}
          </h3>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="block text-sm font-medium text-brand-chocolate sm:col-span-2 lg:col-span-1">
              Label
              <input
                type="text"
                required
                maxLength={120}
                value={formValues.label}
                onChange={(event) =>
                  onFieldChange("label", event.currentTarget.value)
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
              />
            </label>
            <label className="block text-sm font-medium text-brand-chocolate">
              Width (in)
              <input
                type="text"
                inputMode="decimal"
                required
                placeholder="12.00"
                value={formValues.widthIn}
                onChange={(event) =>
                  onFieldChange("widthIn", event.currentTarget.value)
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal tabular-nums text-brand-chocolate"
              />
            </label>
            <label className="block text-sm font-medium text-brand-chocolate">
              Height (in)
              <input
                type="text"
                inputMode="decimal"
                required
                placeholder="16.00"
                value={formValues.heightIn}
                onChange={(event) =>
                  onFieldChange("heightIn", event.currentTarget.value)
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal tabular-nums text-brand-chocolate"
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-sm font-medium text-brand-chocolate">
              Price (USD)
              <input
                type="text"
                inputMode="decimal"
                required
                placeholder="49.00"
                value={formValues.priceDollars}
                onChange={(event) =>
                  onFieldChange("priceDollars", event.currentTarget.value)
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal tabular-nums text-brand-chocolate"
              />
            </label>
            <label className="block text-sm font-medium text-brand-chocolate">
              Compare-at price (optional)
              <input
                type="text"
                inputMode="decimal"
                placeholder="69.00"
                value={formValues.compareAtDollars}
                onChange={(event) =>
                  onFieldChange("compareAtDollars", event.currentTarget.value)
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal tabular-nums text-brand-chocolate"
              />
              {previewDiscount !== null ? (
                <span className="mt-1 block text-xs font-semibold text-brand-chocolate">
                  {previewDiscount}% off (integer floor preview)
                </span>
              ) : null}
            </label>
            <label className="block text-sm font-medium text-brand-chocolate">
              Sort order
              <input
                type="number"
                required
                min={0}
                max={10000}
                step={1}
                value={formValues.sortOrder}
                onChange={(event) =>
                  onFieldChange("sortOrder", event.currentTarget.value)
                }
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-sm text-brand-chocolate">
            <input
              type="checkbox"
              checked={formValues.active}
              onChange={(event) =>
                onFieldChange("active", event.currentTarget.checked)
              }
              className="size-4 accent-brand-chocolate"
            />
            Active size
          </label>

          <fieldset className="space-y-2 border-t border-brand-camel/30 pt-4">
            <legend className="text-sm font-medium text-brand-chocolate">
              Attributes (max 8)
            </legend>
            <p className="text-xs text-brand-chocolate/70">
              Saving changed attributes replaces the entire attributes map.
              Lowercase keys only (<code>a-z</code>, <code>0-9</code>,{" "}
              <code>_</code>).
            </p>
            {formValues.attributes.map((row, index) => (
              <div
                key={index}
                className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
              >
                <input
                  type="text"
                  placeholder="name (e.g. shape)"
                  aria-label={`Attribute ${index + 1} name`}
                  value={row.key}
                  onChange={(event) =>
                    onAttributeChange(index, "key", event.currentTarget.value)
                  }
                  className="min-h-10 rounded-soft border border-brand-camel/60 bg-brand-white px-3 font-mono text-xs text-brand-chocolate"
                />
                <input
                  type="text"
                  placeholder="value (e.g. Circle)"
                  aria-label={`Attribute ${index + 1} value`}
                  value={row.value}
                  onChange={(event) =>
                    onAttributeChange(index, "value", event.currentTarget.value)
                  }
                  className="min-h-10 rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-xs text-brand-chocolate"
                />
                <button
                  type="button"
                  onClick={() => onRemoveAttribute(index)}
                  className="min-h-10 rounded-soft border border-brand-camel/60 px-3 text-xs font-semibold text-brand-chocolate hover:bg-brand-white"
                >
                  Remove
                </button>
              </div>
            ))}
            {formValues.attributes.length < 8 ? (
              <button
                type="button"
                onClick={onAddAttribute}
                className="min-h-9 rounded-soft border border-brand-chocolate px-3 text-xs font-semibold text-brand-chocolate hover:bg-brand-white"
              >
                Add attribute
              </button>
            ) : null}
          </fieldset>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 rounded-soft bg-brand-chocolate px-5 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:cursor-wait disabled:opacity-70"
            >
              {saving ? "Saving…" : "Save size"}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={onCancel}
              className="min-h-11 rounded-soft border border-brand-camel/70 px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-white disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {sizes.length === 0 ? (
        <p className="text-sm text-brand-chocolate/70">
          No sizes configured yet.
        </p>
      ) : (
        <ul className="divide-y divide-brand-camel/25">
          {sizes.map((size) => {
            const discount = computePreviewDiscount(
              size.priceUsdCents,
              size.compareAtPriceUsdCents,
            );
            const attrEntries = Object.entries(size.attributes);
            return (
              <li
                key={size.id}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-brand-chocolate">
                      {size.label}
                    </span>
                    <AdminBadge tone={size.active ? "active" : "archived"}>
                      {size.active ? "Active" : "Inactive"}
                    </AdminBadge>
                  </div>
                  <p className="text-sm text-brand-chocolate/80">
                    {size.widthIn} × {size.heightIn} in ·{" "}
                    <strong className="tabular-nums text-brand-chocolate">
                      {formatUsdCents(size.priceUsdCents)} USD
                    </strong>
                    {size.compareAtPriceUsdCents !== null ? (
                      <>
                        {" "}
                        ·{" "}
                        <span className="tabular-nums line-through">
                          {formatUsdCents(size.compareAtPriceUsdCents)}
                        </span>
                        {discount !== null ? (
                          <span className="ml-1.5 text-xs font-semibold text-brand-chocolate">
                            {discount}% off
                          </span>
                        ) : null}
                      </>
                    ) : null}
                  </p>
                  {attrEntries.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {attrEntries.map(([k, v]) => (
                        <span
                          key={k}
                          className="rounded-soft border border-brand-camel/40 bg-brand-papaya/25 px-2 py-0.5 text-xs text-brand-chocolate"
                        >
                          {k}: {v}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <p className="text-xs text-brand-chocolate/60">
                    Sort {size.sortOrder} · Updated{" "}
                    <AdminTimestamp isoString={size.updatedAt} />
                  </p>
                </div>

                {role === "admin" ? (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => onStartEdit(size)}
                      className="min-h-9 rounded-soft border border-brand-chocolate px-3 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/50 disabled:opacity-60"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => onToggleArchive(size)}
                      className="min-h-9 rounded-soft border border-brand-camel/70 px-3 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/40 disabled:opacity-60"
                    >
                      {size.active ? "Archive" : "Restore"}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
