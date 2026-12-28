"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import Image from "next/image";

import {
  adminTemplateCreateSchema,
  adminTemplatePatchSchema,
  type AdminSize,
  type AdminTemplate,
  type AdminTemplateImageUpload,
  type PurchaseMode,
} from "@/server/validators/catalog";

import {
  AdminBadge,
  AdminErrorBanner,
  AdminSuccessBanner,
} from "../admin-feedback";
import { AdminTimestamp } from "../admin-timestamp";
import {
  createAdminTemplate,
  updateAdminTemplate,
  uploadTemplateImage,
} from "./admin-api-client";
import { MAX_TEMPLATE_CANVAS_PX, validateImageFileHint } from "./admin-pricing";

export type TemplateFormValues = {
  sizeId: string;
  variantLabel: string;
  templateImageKey: string;
  x: string;
  y: string;
  width: string;
  height: string;
  bleedPx: string;
  edgeMode: "none" | "wrap" | "mirror";
  thicknessMm: string;
  material: string;
  sortOrder: string;
};

function emptyTemplateForm(): TemplateFormValues {
  return {
    sizeId: "",
    variantLabel: "",
    templateImageKey: "",
    x: "0",
    y: "0",
    width: "",
    height: "",
    bleedPx: "0",
    edgeMode: "none",
    thicknessMm: "",
    material: "",
    sortOrder: "0",
  };
}

function templateToForm(template: AdminTemplate): TemplateFormValues {
  return {
    sizeId: template.sizeId ?? "",
    variantLabel: template.variantLabel,
    templateImageKey: template.templateImageKey,
    x: String(template.printArea.x),
    y: String(template.printArea.y),
    width: String(template.printArea.width),
    height: String(template.printArea.height),
    bleedPx: String(template.bleedPx),
    edgeMode: template.edgeMode,
    thicknessMm:
      template.thicknessMm !== null ? String(template.thicknessMm) : "",
    material: template.material ?? "",
    sortOrder: String(template.sortOrder),
  };
}

const THICKNESS_DECIMAL_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const INTEGER_PATTERN = /^\d+$/;

function parseRequiredInteger(
  raw: string,
  label: string,
  min: number,
  max: number,
): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: false, message: `${label} is required.` };
  }
  if (!INTEGER_PATTERN.test(trimmed)) {
    return {
      ok: false,
      message: `${label} must be a whole number from ${min} to ${max}.`,
    };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return {
      ok: false,
      message: `${label} must be a whole number from ${min} to ${max}.`,
    };
  }
  return { ok: true, value };
}

export function parseThicknessMm(
  raw: string,
): { ok: true; value: number | null } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (!THICKNESS_DECIMAL_PATTERN.test(trimmed)) {
    return {
      ok: false,
      message:
        "Thickness must be a positive number with at most 2 decimal places (max 9999.99).",
    };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0 || value > 9999.99) {
    return {
      ok: false,
      message:
        "Thickness must be a positive number with at most 2 decimal places (max 9999.99).",
    };
  }
  return { ok: true, value };
}

/**
 * Synchronizes templateImageKey and print-area bounds to the newly uploaded
 * stored PNG dimensions so stale dimensions from a prior image are never kept.
 */
export function applyUploadedTemplateImage(
  prev: TemplateFormValues,
  uploaded: AdminTemplateImageUpload,
): TemplateFormValues {
  return {
    ...prev,
    templateImageKey: uploaded.key,
    x: "0",
    y: "0",
    width: String(uploaded.width),
    height: String(uploaded.height),
  };
}

export type ParsedTemplateNumericFields = {
  printArea: { x: number; y: number; width: number; height: number };
  bleedPx: number;
  sortOrder: number;
  thicknessMm: number | null;
};

export function validateTemplateNumericFields(
  formValues: TemplateFormValues,
  uploadedPreview: AdminTemplateImageUpload | null,
):
  | { ok: true; data: ParsedTemplateNumericFields }
  | { ok: false; message: string } {
  const x = parseRequiredInteger(
    formValues.x,
    "Print area X",
    0,
    MAX_TEMPLATE_CANVAS_PX,
  );
  if (!x.ok) return x;
  const y = parseRequiredInteger(
    formValues.y,
    "Print area Y",
    0,
    MAX_TEMPLATE_CANVAS_PX,
  );
  if (!y.ok) return y;
  const width = parseRequiredInteger(
    formValues.width,
    "Print area width",
    1,
    MAX_TEMPLATE_CANVAS_PX,
  );
  if (!width.ok) return width;
  const height = parseRequiredInteger(
    formValues.height,
    "Print area height",
    1,
    MAX_TEMPLATE_CANVAS_PX,
  );
  if (!height.ok) return height;

  if (x.value + width.value > MAX_TEMPLATE_CANVAS_PX) {
    return {
      ok: false,
      message: `Print area X + width must not exceed ${MAX_TEMPLATE_CANVAS_PX} px.`,
    };
  }
  if (y.value + height.value > MAX_TEMPLATE_CANVAS_PX) {
    return {
      ok: false,
      message: `Print area Y + height must not exceed ${MAX_TEMPLATE_CANVAS_PX} px.`,
    };
  }
  if (
    uploadedPreview &&
    (x.value + width.value > uploadedPreview.width ||
      y.value + height.value > uploadedPreview.height)
  ) {
    return {
      ok: false,
      message: `Print area must fit within the stored template image dimensions (${uploadedPreview.width} × ${uploadedPreview.height} px).`,
    };
  }

  const bleedPx = parseRequiredInteger(formValues.bleedPx, "Bleed", 0, 300);
  if (!bleedPx.ok) return bleedPx;
  const sortOrder = parseRequiredInteger(
    formValues.sortOrder,
    "Sort order",
    0,
    10000,
  );
  if (!sortOrder.ok) return sortOrder;
  const thicknessMm = parseThicknessMm(formValues.thicknessMm);
  if (!thicknessMm.ok) return thicknessMm;

  return {
    ok: true,
    data: {
      printArea: {
        x: x.value,
        y: y.value,
        width: width.value,
        height: height.value,
      },
      bleedPx: bleedPx.value,
      sortOrder: sortOrder.value,
      thicknessMm: thicknessMm.value,
    },
  };
}

export function AdminTemplatesEditor({
  role,
  productId,
  purchaseMode,
  sizes,
  templates,
  onTemplateCreated,
  onTemplateUpdated,
  onReload,
}: {
  role: "admin" | "staff";
  productId: string;
  purchaseMode: PurchaseMode;
  sizes: readonly AdminSize[];
  templates: readonly AdminTemplate[];
  onTemplateCreated: (template: AdminTemplate) => void;
  onTemplateUpdated: (template: AdminTemplate) => void;
  onReload: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<TemplateFormValues | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadedPreview, setUploadedPreview] =
    useState<AdminTemplateImageUpload | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [staleWrite, setStaleWrite] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const clearFeedback = () => {
    setErrorMessage(null);
    setStaleWrite(false);
    setSuccessMessage(null);
  };

  const handleSelectFile = useCallback((file: File | null) => {
    clearFeedback();
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const hint = validateImageFileHint(file);
    if (hint) {
      setSelectedFile(null);
      setErrorMessage(hint);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setSelectedFile(file);
  }, []);

  const handleUpload = useCallback(async () => {
    if (role !== "admin" || uploading || saving || !selectedFile) return;
    setUploading(true);
    clearFeedback();

    const res = await uploadTemplateImage(productId, selectedFile);
    setUploading(false);

    if (!res.ok) {
      if (res.aborted) return;
      setErrorMessage(res.error.message);
      return;
    }

    setUploadedPreview(res.data);
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setFormValues((prev) =>
      prev ? applyUploadedTemplateImage(prev, res.data) : prev,
    );
    setSuccessMessage(
      res.data.downscaled
        ? "Template PNG uploaded and downscaled. Print area was reset to the stored dimensions."
        : "Template PNG uploaded. Print area was synchronized to the stored dimensions.",
    );
  }, [role, uploading, saving, selectedFile, productId]);

  const handleStartCreate = useCallback(() => {
    setEditingKey("new");
    setFormValues(emptyTemplateForm());
    setUploadedPreview(null);
    setSelectedFile(null);
    clearFeedback();
  }, []);

  const handleStartEdit = useCallback((template: AdminTemplate) => {
    setEditingKey(template.id);
    setFormValues(templateToForm(template));
    setUploadedPreview(null);
    setSelectedFile(null);
    clearFeedback();
  }, []);

  const handleCancel = useCallback(() => {
    setEditingKey(null);
    setFormValues(null);
    setUploadedPreview(null);
    setSelectedFile(null);
    setErrorMessage(null);
    setStaleWrite(false);
  }, []);

  const handleFieldChange = useCallback(
    <K extends keyof TemplateFormValues>(
      field: K,
      value: TemplateFormValues[K],
    ) => {
      setFormValues((prev) => (prev ? { ...prev, [field]: value } : prev));
    },
    [],
  );

  const handleResetDimensions = useCallback(() => {
    if (!uploadedPreview) return;
    setFormValues((prev) =>
      prev ? applyUploadedTemplateImage(prev, uploadedPreview) : prev,
    );
    setErrorMessage(null);
  }, [uploadedPreview]);

  const handleSubmit = useCallback(async () => {
    if (role !== "admin" || !editingKey || !formValues) return;

    const numeric = validateTemplateNumericFields(formValues, uploadedPreview);
    if (!numeric.ok) {
      setErrorMessage(numeric.message);
      setStaleWrite(false);
      return;
    }

    const { printArea, bleedPx, sortOrder, thicknessMm } = numeric.data;
    const { x, y, width, height } = printArea;
    const material =
      formValues.material.trim() === "" ? null : formValues.material.trim();
    const sizeId = formValues.sizeId === "" ? null : formValues.sizeId;

    if (editingKey === "new") {
      const parsed = adminTemplateCreateSchema(productId).safeParse({
        sizeId,
        variantLabel: formValues.variantLabel,
        templateImageKey: formValues.templateImageKey.trim(),
        printArea,
        bleedPx,
        edgeMode: formValues.edgeMode,
        thicknessMm,
        material,
        sortOrder,
      });
      if (!parsed.success) {
        setErrorMessage(
          "Please upload a template PNG and verify variant label, print area (within 2400 × 2400), bleed (0–300), and edge mode.",
        );
        setStaleWrite(false);
        return;
      }

      setSaving(true);
      clearFeedback();
      const res = await createAdminTemplate(productId, parsed.data);
      setSaving(false);

      if (!res.ok) {
        if (res.aborted) return;
        setErrorMessage(res.error.message);
        setStaleWrite(res.error.code === "stale_write");
        return;
      }

      onTemplateCreated(res.data);
      setEditingKey(null);
      setFormValues(null);
      setUploadedPreview(null);
      setSuccessMessage(`Created template "${res.data.variantLabel}".`);
      return;
    }

    const existing = templates.find((item) => item.id === editingKey);
    if (!existing) return;

    const changes: Record<string, unknown> = {
      expectedUpdatedAt: existing.updatedAt,
    };
    if (sizeId !== existing.sizeId) changes.sizeId = sizeId;
    if (formValues.variantLabel !== existing.variantLabel) {
      changes.variantLabel = formValues.variantLabel;
    }
    if (formValues.templateImageKey.trim() !== existing.templateImageKey) {
      changes.templateImageKey = formValues.templateImageKey.trim();
    }
    if (
      x !== existing.printArea.x ||
      y !== existing.printArea.y ||
      width !== existing.printArea.width ||
      height !== existing.printArea.height
    ) {
      changes.printArea = printArea;
    }
    if (bleedPx !== existing.bleedPx) changes.bleedPx = bleedPx;
    if (formValues.edgeMode !== existing.edgeMode) {
      changes.edgeMode = formValues.edgeMode;
    }
    if (thicknessMm !== existing.thicknessMm) changes.thicknessMm = thicknessMm;
    if (material !== existing.material) changes.material = material;
    if (sortOrder !== existing.sortOrder) changes.sortOrder = sortOrder;

    if (Object.keys(changes).length === 1) {
      setSuccessMessage("No changes to save.");
      setErrorMessage(null);
      return;
    }

    const parsed = adminTemplatePatchSchema(productId).safeParse(changes);
    if (!parsed.success) {
      setErrorMessage("Please review the template fields and try again.");
      setStaleWrite(false);
      return;
    }

    setSaving(true);
    clearFeedback();
    const res = await updateAdminTemplate(productId, existing.id, parsed.data);
    setSaving(false);

    if (!res.ok) {
      if (res.aborted) return;
      setErrorMessage(res.error.message);
      setStaleWrite(res.error.code === "stale_write");
      return;
    }

    onTemplateUpdated(res.data);
    setEditingKey(null);
    setFormValues(null);
    setUploadedPreview(null);
    setSuccessMessage(`Saved template "${res.data.variantLabel}".`);
  }, [
    role,
    editingKey,
    formValues,
    uploadedPreview,
    productId,
    templates,
    onTemplateCreated,
    onTemplateUpdated,
  ]);

  const handleToggleArchive = useCallback(
    async (template: AdminTemplate) => {
      if (role !== "admin" || saving) return;
      const parsed = adminTemplatePatchSchema(productId).safeParse({
        active: !template.active,
        expectedUpdatedAt: template.updatedAt,
      });
      if (!parsed.success) return;

      setSaving(true);
      clearFeedback();
      const res = await updateAdminTemplate(
        productId,
        template.id,
        parsed.data,
      );
      setSaving(false);

      if (!res.ok) {
        if (res.aborted) return;
        setErrorMessage(res.error.message);
        setStaleWrite(res.error.code === "stale_write");
        return;
      }

      onTemplateUpdated(res.data);
      if (editingKey === template.id) {
        setEditingKey(null);
        setFormValues(null);
        setUploadedPreview(null);
      }
      setSuccessMessage(
        res.data.active
          ? `Restored template "${res.data.variantLabel}".`
          : `Archived template "${res.data.variantLabel}".`,
      );
    },
    [role, saving, productId, onTemplateUpdated, editingKey],
  );

  return (
    <AdminTemplatesEditorContent
      role={role}
      purchaseMode={purchaseMode}
      sizes={sizes}
      templates={templates}
      editingKey={editingKey}
      formValues={formValues}
      uploadedPreview={uploadedPreview}
      selectedFileName={selectedFile?.name ?? null}
      uploading={uploading}
      saving={saving}
      errorMessage={errorMessage}
      staleWrite={staleWrite}
      successMessage={successMessage}
      fileInputRef={fileInputRef}
      onSelectFile={handleSelectFile}
      onUpload={handleUpload}
      onStartCreate={handleStartCreate}
      onStartEdit={handleStartEdit}
      onCancel={handleCancel}
      onFieldChange={handleFieldChange}
      onResetDimensions={handleResetDimensions}
      onSubmit={handleSubmit}
      onToggleArchive={handleToggleArchive}
      onReload={onReload}
    />
  );
}

export function AdminTemplatesEditorContent({
  role,
  purchaseMode,
  sizes,
  templates,
  editingKey,
  formValues,
  uploadedPreview,
  selectedFileName,
  uploading,
  saving,
  errorMessage,
  staleWrite,
  successMessage,
  fileInputRef,
  onSelectFile,
  onUpload,
  onStartCreate,
  onStartEdit,
  onCancel,
  onFieldChange,
  onResetDimensions,
  onSubmit,
  onToggleArchive,
  onReload,
}: {
  role: "admin" | "staff";
  purchaseMode: PurchaseMode;
  sizes: readonly AdminSize[];
  templates: readonly AdminTemplate[];
  editingKey: string | null;
  formValues: TemplateFormValues | null;
  uploadedPreview: AdminTemplateImageUpload | null;
  selectedFileName: string | null;
  uploading: boolean;
  saving: boolean;
  errorMessage: string | null;
  staleWrite: boolean;
  successMessage: string | null;
  fileInputRef?: React.RefObject<HTMLInputElement | null>;
  onSelectFile: (file: File | null) => void;
  onUpload: () => void;
  onStartCreate: () => void;
  onStartEdit: (template: AdminTemplate) => void;
  onCancel: () => void;
  onFieldChange: <K extends keyof TemplateFormValues>(
    field: K,
    value: TemplateFormValues[K],
  ) => void;
  onResetDimensions?: () => void;
  onSubmit: () => void;
  onToggleArchive: (template: AdminTemplate) => void;
  onReload: () => void;
}) {
  const previewOverlay = (() => {
    if (!uploadedPreview || !formValues) return null;
    const x = Number(formValues.x);
    const y = Number(formValues.y);
    const w = Number(formValues.width);
    const h = Number(formValues.height);
    if (
      ![x, y, w, h].every(Number.isFinite) ||
      x < 0 ||
      y < 0 ||
      w <= 0 ||
      h <= 0
    ) {
      return null;
    }
    const leftPct = (x / uploadedPreview.width) * 100;
    const topPct = (y / uploadedPreview.height) * 100;
    const widthPct = (w / uploadedPreview.width) * 100;
    const heightPct = (h / uploadedPreview.height) * 100;
    const exceeds =
      x + w > uploadedPreview.width || y + h > uploadedPreview.height;
    return { leftPct, topPct, widthPct, heightPct, exceeds };
  })();

  return (
    <section
      aria-labelledby="templates-heading"
      aria-busy={uploading || undefined}
      className="space-y-4 rounded-panel border border-brand-camel/40 bg-brand-white p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="templates-heading"
          className="font-display text-2xl text-brand-chocolate"
        >
          Templates ({templates.length})
        </h2>
        {role === "admin" && purchaseMode === "buy" ? (
          <button
            type="button"
            disabled={saving || uploading || editingKey === "new"}
            onClick={onStartCreate}
            className="min-h-10 rounded-soft bg-brand-chocolate px-4 text-xs font-semibold uppercase tracking-wide text-brand-white hover:bg-[#74421f] disabled:opacity-60"
          >
            Add template
          </button>
        ) : role === "staff" ? (
          <AdminBadge tone="neutral">Read-only</AdminBadge>
        ) : null}
      </div>

      {purchaseMode === "quote" ? (
        <p className="rounded-soft border border-brand-camel/35 bg-brand-papaya/25 p-3 text-sm text-brand-chocolate/80">
          Templates are only available for buy products.
        </p>
      ) : null}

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
          className="space-y-5 rounded-soft border border-brand-camel/45 bg-brand-papaya/20 p-4 sm:p-5"
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <h3 className="font-display text-xl text-brand-chocolate">
            {editingKey === "new" ? "New template" : "Edit template"}
          </h3>

          <div className="space-y-3 rounded-soft border border-brand-camel/35 bg-brand-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-chocolate/70">
              1. Template PNG upload
            </p>
            <p className="text-xs leading-5 text-brand-chocolate/75">
              Stored as PNG (max {MAX_TEMPLATE_CANVAS_PX} px longest side).
              Template uploads do not change the product&apos;s{" "}
              <code>updatedAt</code>.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <input
                ref={fileInputRef}
                type="file"
                aria-label="Choose template image file"
                accept="image/jpeg,image/png,image/webp"
                disabled={uploading || saving}
                onChange={(event) => {
                  onSelectFile(event.currentTarget.files?.[0] ?? null);
                }}
                className="block min-w-0 flex-1 text-sm text-brand-chocolate file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-soft file:border file:border-brand-chocolate file:bg-brand-white file:px-3 file:text-xs file:font-semibold file:text-brand-chocolate disabled:opacity-60"
              />
              <button
                type="button"
                disabled={uploading || saving || !selectedFileName}
                onClick={onUpload}
                className="min-h-10 shrink-0 rounded-soft border border-brand-chocolate bg-brand-white px-4 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/60 disabled:opacity-50"
              >
                {uploading ? "Uploading…" : "Upload template PNG"}
              </button>
            </div>

            {uploadedPreview ? (
              <div className="space-y-3 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-brand-chocolate">
                    Stored image dimensions:{" "}
                    <strong>
                      {uploadedPreview.width} × {uploadedPreview.height} px
                    </strong>
                  </p>
                  {onResetDimensions ? (
                    <button
                      type="button"
                      disabled={saving || uploading}
                      onClick={onResetDimensions}
                      className="min-h-9 rounded-soft border border-brand-camel/70 bg-brand-white px-3 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/40 disabled:opacity-50"
                    >
                      Reset to stored dimensions
                    </button>
                  ) : null}
                </div>
                {uploadedPreview.downscaled ? (
                  <div
                    role="alert"
                    className="rounded-soft border border-amber-700/40 bg-amber-50 p-3 text-xs leading-5 text-amber-950"
                  >
                    <strong>Image downscaled:</strong> The uploaded file
                    exceeded {MAX_TEMPLATE_CANVAS_PX} px and was resized.
                    Measure print area against the stored image dimensions (
                    {uploadedPreview.width} × {uploadedPreview.height} px), not
                    the original file.
                  </div>
                ) : null}

                <div
                  aria-label="Print area preview"
                  className="relative mx-auto max-w-md overflow-hidden rounded-soft border border-brand-camel/50 bg-brand-white"
                  style={{
                    aspectRatio: `${uploadedPreview.width} / ${uploadedPreview.height}`,
                  }}
                >
                  <Image
                    src={uploadedPreview.url}
                    alt="Uploaded template preview"
                    fill
                    sizes="(max-width: 640px) 90vw, 448px"
                    className="object-contain"
                  />
                  {previewOverlay ? (
                    <div
                      aria-hidden="true"
                      className={`pointer-events-none absolute border-2 ${
                        previewOverlay.exceeds
                          ? "border-red-700 bg-red-500/15"
                          : "border-brand-chocolate bg-brand-papaya/25"
                      }`}
                      style={{
                        left: `${previewOverlay.leftPct}%`,
                        top: `${previewOverlay.topPct}%`,
                        width: `${previewOverlay.widthPct}%`,
                        height: `${previewOverlay.heightPct}%`,
                      }}
                    />
                  ) : null}
                </div>
                {previewOverlay?.exceeds ? (
                  <p className="text-xs font-medium text-red-900">
                    Warning: Print area extends beyond the stored image
                    dimensions ({uploadedPreview.width} ×{" "}
                    {uploadedPreview.height} px).
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="space-y-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-chocolate/70">
              2. Template metadata &amp; print area
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-brand-chocolate">
                Variant label
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={formValues.variantLabel}
                  onChange={(event) =>
                    onFieldChange("variantLabel", event.currentTarget.value)
                  }
                  className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
                />
              </label>

              <label className="block text-sm font-medium text-brand-chocolate">
                Applies to size
                <select
                  value={formValues.sizeId}
                  onChange={(event) =>
                    onFieldChange("sizeId", event.currentTarget.value)
                  }
                  className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
                >
                  <option value="">All sizes</option>
                  {sizes.map((size) => (
                    <option key={size.id} value={size.id}>
                      {size.label}
                      {size.active ? "" : " (Archived)"}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block text-sm font-medium text-brand-chocolate">
              Template image key
              <input
                type="text"
                required
                value={formValues.templateImageKey}
                onChange={(event) =>
                  onFieldChange("templateImageKey", event.currentTarget.value)
                }
                placeholder="Upload a PNG above to populate"
                className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 font-mono text-xs font-normal text-brand-chocolate"
              />
            </label>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(["x", "y", "width", "height"] as const).map((field) => (
                <label
                  key={field}
                  className="block text-xs font-semibold uppercase tracking-wide text-brand-chocolate/75"
                >
                  {field} (px)
                  <input
                    type="number"
                    required
                    min={field === "x" || field === "y" ? 0 : 1}
                    max={MAX_TEMPLATE_CANVAS_PX}
                    step={1}
                    value={formValues[field]}
                    onChange={(event) =>
                      onFieldChange(field, event.currentTarget.value)
                    }
                    className="mt-1.5 min-h-10 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal tabular-nums text-brand-chocolate"
                  />
                </label>
              ))}
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block text-sm font-medium text-brand-chocolate">
                Edge mode
                <select
                  value={formValues.edgeMode}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (
                      value === "none" ||
                      value === "wrap" ||
                      value === "mirror"
                    ) {
                      onFieldChange("edgeMode", value);
                    }
                  }}
                  className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
                >
                  <option value="none">None</option>
                  <option value="wrap">Wrap</option>
                  <option value="mirror">Mirror</option>
                </select>
              </label>
              <label className="block text-sm font-medium text-brand-chocolate">
                Bleed (px)
                <input
                  type="number"
                  required
                  min={0}
                  max={300}
                  step={1}
                  value={formValues.bleedPx}
                  onChange={(event) =>
                    onFieldChange("bleedPx", event.currentTarget.value)
                  }
                  className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal tabular-nums text-brand-chocolate"
                />
              </label>
              <label className="block text-sm font-medium text-brand-chocolate">
                Thickness (mm)
                <input
                  type="number"
                  min={0.01}
                  max={9999.99}
                  step="0.01"
                  value={formValues.thicknessMm}
                  onChange={(event) =>
                    onFieldChange("thicknessMm", event.currentTarget.value)
                  }
                  className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal tabular-nums text-brand-chocolate"
                />
              </label>
              <label className="block text-sm font-medium text-brand-chocolate">
                Material
                <input
                  type="text"
                  maxLength={60}
                  value={formValues.material}
                  onChange={(event) =>
                    onFieldChange("material", event.currentTarget.value)
                  }
                  className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
                />
              </label>
            </div>

            <label className="block max-w-40 text-sm font-medium text-brand-chocolate">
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

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={saving || uploading}
              className="min-h-11 rounded-soft bg-brand-chocolate px-5 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:cursor-wait disabled:opacity-70"
            >
              {saving ? "Saving…" : "Save template"}
            </button>
            <button
              type="button"
              disabled={saving || uploading}
              onClick={onCancel}
              className="min-h-11 rounded-soft border border-brand-camel/70 px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-white disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {templates.length === 0 ? (
        <p className="text-sm text-brand-chocolate/70">
          No templates configured yet.
        </p>
      ) : (
        <ul className="divide-y divide-brand-camel/25">
          {templates.map((template) => {
            const matchedSize = template.sizeId
              ? sizes.find((size) => size.id === template.sizeId)
              : null;
            return (
              <li
                key={template.id}
                className="flex flex-col gap-4 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex gap-4">
                  <div className="relative size-20 shrink-0 overflow-hidden rounded-soft border border-brand-camel/35 bg-brand-papaya/25">
                    <Image
                      src={template.templateImageUrl}
                      alt={`${template.variantLabel} template`}
                      fill
                      sizes="80px"
                      className="object-contain"
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-brand-chocolate">
                        {template.variantLabel}
                      </span>
                      <AdminBadge
                        tone={template.active ? "active" : "archived"}
                      >
                        {template.active ? "Active" : "Archived"}
                      </AdminBadge>
                    </div>
                    <p className="text-xs text-brand-chocolate/80">
                      Scope: {matchedSize ? matchedSize.label : "All sizes"} ·
                      Edge: {template.edgeMode} · Bleed: {template.bleedPx} px
                    </p>
                    <p className="text-xs text-brand-chocolate/75">
                      Print area: {template.printArea.width} ×{" "}
                      {template.printArea.height} px at ({template.printArea.x},{" "}
                      {template.printArea.y})
                      {template.material
                        ? ` · Material: ${template.material}`
                        : ""}
                      {template.thicknessMm !== null
                        ? ` · ${template.thicknessMm} mm`
                        : ""}
                    </p>
                    <p className="text-xs text-brand-chocolate/60">
                      Sort {template.sortOrder} · Updated{" "}
                      <AdminTimestamp isoString={template.updatedAt} />
                    </p>
                  </div>
                </div>

                {role === "admin" ? (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={saving || uploading}
                      onClick={() => onStartEdit(template)}
                      className="min-h-9 rounded-soft border border-brand-chocolate px-3 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/50 disabled:opacity-60"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={saving || uploading}
                      onClick={() => onToggleArchive(template)}
                      className="min-h-9 rounded-soft border border-brand-camel/70 px-3 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/40 disabled:opacity-60"
                    >
                      {template.active ? "Archive" : "Restore"}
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
