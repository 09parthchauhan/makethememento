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
import { parseRequiredInteger, type FieldConflict } from "./admin-format";
import {
  mapImageUploadError,
  MAX_TEMPLATE_CANVAS_PX,
  validateImageFileHint,
} from "./admin-pricing";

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

export type TemplateSnapshot = {
  sizeId: string | null;
  variantLabel: string;
  templateImageKey: string;
  printArea: { x: number; y: number; width: number; height: number };
  bleedPx: number;
  edgeMode: "none" | "wrap" | "mirror";
  thicknessMm: number | null;
  material: string | null;
  sortOrder: number;
  active: boolean;
};

export type TemplateEditDraft = {
  key: string;
  baseUpdatedAt: string | null;
  baseSnapshot: TemplateSnapshot | null;
  values: TemplateFormValues;
};

export type ParsedTemplatePatchValues = {
  sizeId: string | null;
  variantLabel: string;
  templateImageKey: string;
  printArea: { x: number; y: number; width: number; height: number };
  bleedPx: number;
  edgeMode: "none" | "wrap" | "mirror";
  thicknessMm: number | null;
  material: string | null;
  sortOrder: number;
};

function templateToSnapshot(template: AdminTemplate): TemplateSnapshot {
  return {
    sizeId: template.sizeId,
    variantLabel: template.variantLabel,
    templateImageKey: template.templateImageKey,
    printArea: { ...template.printArea },
    bleedPx: template.bleedPx,
    edgeMode: template.edgeMode,
    thicknessMm: template.thicknessMm,
    material: template.material,
    sortOrder: template.sortOrder,
    active: template.active,
  };
}

export function templateToDraft(template: AdminTemplate): TemplateEditDraft {
  return {
    key: template.id,
    baseUpdatedAt: template.updatedAt,
    baseSnapshot: templateToSnapshot(template),
    values: templateToForm(template),
  };
}

export function detectTemplateConflicts(
  draft: TemplateEditDraft,
  server: AdminTemplate,
): FieldConflict[] {
  const prev = draft.baseSnapshot;
  if (!prev) return [];
  const conflicts: FieldConflict[] = [];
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
    "Size scope",
    draft.values.sizeId,
    prev.sizeId ?? "",
    server.sizeId ?? "",
  );
  check(
    "Variant label",
    draft.values.variantLabel,
    prev.variantLabel,
    server.variantLabel,
  );
  check(
    "Template image key",
    draft.values.templateImageKey.trim(),
    prev.templateImageKey,
    server.templateImageKey,
  );
  check(
    "Print area X",
    draft.values.x.trim(),
    String(prev.printArea.x),
    String(server.printArea.x),
  );
  check(
    "Print area Y",
    draft.values.y.trim(),
    String(prev.printArea.y),
    String(server.printArea.y),
  );
  check(
    "Print area width",
    draft.values.width.trim(),
    String(prev.printArea.width),
    String(server.printArea.width),
  );
  check(
    "Print area height",
    draft.values.height.trim(),
    String(prev.printArea.height),
    String(server.printArea.height),
  );
  check(
    "Bleed",
    draft.values.bleedPx.trim(),
    String(prev.bleedPx),
    String(server.bleedPx),
  );
  check("Edge mode", draft.values.edgeMode, prev.edgeMode, server.edgeMode);
  check(
    "Thickness",
    draft.values.thicknessMm.trim(),
    prev.thicknessMm !== null ? String(prev.thicknessMm) : "",
    server.thicknessMm !== null ? String(server.thicknessMm) : "",
  );
  check(
    "Material",
    draft.values.material.trim(),
    prev.material ?? "",
    server.material ?? "",
  );
  check(
    "Sort order",
    draft.values.sortOrder.trim(),
    String(prev.sortOrder),
    String(server.sortOrder),
  );
  return conflicts;
}

/**
 * Refreshes untouched fields, baseSnapshot, and baseUpdatedAt on each open
 * template draft from the latest server list while preserving every local edit.
 * If the user replaced templateImageKey, its reset print-area bounds stay intact.
 */
export function applyTemplateReload(
  drafts: Record<string, TemplateEditDraft>,
  latestTemplates: readonly AdminTemplate[],
): Record<string, TemplateEditDraft> {
  const byId = new Map(latestTemplates.map((item) => [item.id, item]));
  let changed = false;
  const next: Record<string, TemplateEditDraft> = {};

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
    const prevThickness =
      prev.thicknessMm !== null ? String(prev.thicknessMm) : "";
    const serverThickness =
      server.thicknessMm !== null ? String(server.thicknessMm) : "";
    const prevMaterial = prev.material ?? "";
    const serverMaterial = server.material ?? "";
    const imageKeyDirty =
      draft.values.templateImageKey.trim() !== prev.templateImageKey;

    const nextValues: TemplateFormValues = {
      sizeId:
        draft.values.sizeId !== (prev.sizeId ?? "")
          ? draft.values.sizeId
          : (server.sizeId ?? ""),
      variantLabel:
        draft.values.variantLabel !== prev.variantLabel
          ? draft.values.variantLabel
          : server.variantLabel,
      templateImageKey: imageKeyDirty
        ? draft.values.templateImageKey
        : server.templateImageKey,
      x:
        imageKeyDirty || draft.values.x.trim() !== String(prev.printArea.x)
          ? draft.values.x
          : String(server.printArea.x),
      y:
        imageKeyDirty || draft.values.y.trim() !== String(prev.printArea.y)
          ? draft.values.y
          : String(server.printArea.y),
      width:
        imageKeyDirty ||
        draft.values.width.trim() !== String(prev.printArea.width)
          ? draft.values.width
          : String(server.printArea.width),
      height:
        imageKeyDirty ||
        draft.values.height.trim() !== String(prev.printArea.height)
          ? draft.values.height
          : String(server.printArea.height),
      bleedPx:
        draft.values.bleedPx.trim() !== String(prev.bleedPx)
          ? draft.values.bleedPx
          : String(server.bleedPx),
      edgeMode:
        draft.values.edgeMode !== prev.edgeMode
          ? draft.values.edgeMode
          : server.edgeMode,
      thicknessMm:
        draft.values.thicknessMm.trim() !== prevThickness
          ? draft.values.thicknessMm
          : serverThickness,
      material:
        draft.values.material.trim() !== prevMaterial
          ? draft.values.material
          : serverMaterial,
      sortOrder:
        draft.values.sortOrder.trim() !== String(prev.sortOrder)
          ? draft.values.sortOrder
          : String(server.sortOrder),
    };
    next[key] = {
      ...draft,
      baseUpdatedAt: server.updatedAt,
      baseSnapshot: templateToSnapshot(server),
      values: nextValues,
    };
  }
  return changed ? next : drafts;
}

/**
 * Computes a minimal PATCH payload by comparing validated values against the
 * draft's reconciled baseSnapshot — never sending untouched stale fields.
 */
export function buildTemplatePatchChanges(
  draft: TemplateEditDraft,
  parsed: ParsedTemplatePatchValues,
): Record<string, unknown> {
  const base = draft.baseSnapshot;
  const changes: Record<string, unknown> = {
    expectedUpdatedAt: draft.baseUpdatedAt,
  };
  if (!base) return changes;
  if (parsed.sizeId !== base.sizeId) changes.sizeId = parsed.sizeId;
  if (parsed.variantLabel !== base.variantLabel) {
    changes.variantLabel = parsed.variantLabel;
  }
  if (parsed.templateImageKey !== base.templateImageKey) {
    changes.templateImageKey = parsed.templateImageKey;
  }
  if (
    parsed.printArea.x !== base.printArea.x ||
    parsed.printArea.y !== base.printArea.y ||
    parsed.printArea.width !== base.printArea.width ||
    parsed.printArea.height !== base.printArea.height
  ) {
    changes.printArea = parsed.printArea;
  }
  if (parsed.bleedPx !== base.bleedPx) changes.bleedPx = parsed.bleedPx;
  if (parsed.edgeMode !== base.edgeMode) changes.edgeMode = parsed.edgeMode;
  if (parsed.thicknessMm !== base.thicknessMm) {
    changes.thicknessMm = parsed.thicknessMm;
  }
  if (parsed.material !== base.material) changes.material = parsed.material;
  if (parsed.sortOrder !== base.sortOrder) changes.sortOrder = parsed.sortOrder;
  return changes;
}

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

export type TemplatePreviewOverlay = {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  exceeds: boolean;
};

/** Computes CSS percentage coordinates for the print-area overlay preview. */
export function computeTemplatePreviewOverlay(
  uploadedPreview: AdminTemplateImageUpload | null,
  formValues: TemplateFormValues | null,
): TemplatePreviewOverlay | null {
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
  const [drafts, setDrafts] = useState<Record<string, TemplateEditDraft>>({});
  const [prevTemplates, setPrevTemplates] = useState(templates);
  const [reconcileKey, setReconcileKey] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadedPreviews, setUploadedPreviews] = useState<
    Record<string, AdminTemplateImageUpload>
  >({});
  const uploadedPreview = editingKey
    ? (uploadedPreviews[editingKey] ?? null)
    : null;
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [staleWriteErrors, setStaleWriteErrors] = useState<
    Record<string, string>
  >({});
  const [fieldConflicts, setFieldConflicts] = useState<
    Record<string, FieldConflict[]>
  >({});
  const [rowStaleWrite, setRowStaleWrite] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Reconcile ONLY the template explicitly reloaded via "Reload latest" so
  // unrelated product reloads never silently rebase open template drafts.
  let effectiveDrafts = drafts;
  let effectiveConflicts = fieldConflicts;
  if (templates !== prevTemplates) {
    setPrevTemplates(templates);
    if (reconcileKey) {
      const server = templates.find((item) => item.id === reconcileKey);
      if (server) {
        const currentDraft = drafts[reconcileKey];
        if (currentDraft) {
          const found = detectTemplateConflicts(currentDraft, server);
          if (found.length > 0) {
            const nextConflicts = {
              ...fieldConflicts,
              [reconcileKey]: found,
            };
            effectiveConflicts = nextConflicts;
            setFieldConflicts(nextConflicts);
          }
        }
        const nextDrafts = applyTemplateReload(drafts, [server]);
        effectiveDrafts = nextDrafts;
        setDrafts(nextDrafts);
      }
      setReconcileKey(null);
    }
  }

  const clearFeedback = () => {
    setErrorMessage(null);
    setRowStaleWrite(false);
    setSuccessMessage(null);
  };

  const clearConflictsFor = useCallback((key: string) => {
    setFieldConflicts((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const clearStaleFor = useCallback((key: string) => {
    setStaleWriteErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const clearPreviewFor = useCallback((key: string) => {
    setUploadedPreviews((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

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
    if (
      role !== "admin" ||
      uploading ||
      saving ||
      !selectedFile ||
      !editingKey
    ) {
      return;
    }
    setUploading(true);
    clearFeedback();

    const res = await uploadTemplateImage(productId, selectedFile);
    setUploading(false);

    if (!res.ok) {
      if (res.aborted) return;
      setErrorMessage(mapImageUploadError(res.error));
      return;
    }

    setUploadedPreviews((prev) => ({ ...prev, [editingKey]: res.data }));
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setDrafts((prev) => {
      const current = prev[editingKey];
      if (!current) return prev;
      return {
        ...prev,
        [editingKey]: {
          ...current,
          values: applyUploadedTemplateImage(current.values, res.data),
        },
      };
    });
    setSuccessMessage(
      res.data.downscaled
        ? "Template PNG uploaded and downscaled. Print area was reset to the stored dimensions."
        : "Template PNG uploaded. Print area was synchronized to the stored dimensions.",
    );
  }, [role, uploading, saving, selectedFile, editingKey, productId]);

  const handleStartCreate = useCallback(() => {
    setEditingKey("new");
    setDrafts((prev) => ({
      ...prev,
      new: prev.new ?? {
        key: "new",
        baseUpdatedAt: null,
        baseSnapshot: null,
        values: emptyTemplateForm(),
      },
    }));
    clearStaleFor("new");
    clearConflictsFor("new");
    setSelectedFile(null);
    clearFeedback();
  }, [clearStaleFor, clearConflictsFor]);

  const handleStartEdit = useCallback(
    (template: AdminTemplate) => {
      setEditingKey(template.id);
      setDrafts((prev) => ({
        ...prev,
        [template.id]: prev[template.id] ?? templateToDraft(template),
      }));
      clearStaleFor(template.id);
      clearConflictsFor(template.id);
      setSelectedFile(null);
      clearFeedback();
    },
    [clearStaleFor, clearConflictsFor],
  );

  const handleCancel = useCallback(() => {
    if (editingKey) {
      setDrafts((prev) => {
        if (!(editingKey in prev)) return prev;
        const next = { ...prev };
        delete next[editingKey];
        return next;
      });
      clearPreviewFor(editingKey);
      clearStaleFor(editingKey);
      clearConflictsFor(editingKey);
    }
    setEditingKey(null);
    setSelectedFile(null);
    setErrorMessage(null);
  }, [editingKey, clearPreviewFor, clearStaleFor, clearConflictsFor]);

  const handleFieldChange = useCallback(
    <K extends keyof TemplateFormValues>(
      field: K,
      value: TemplateFormValues[K],
    ) => {
      if (!editingKey) return;
      setDrafts((prev) => {
        const current = prev[editingKey];
        if (!current) return prev;
        return {
          ...prev,
          [editingKey]: {
            ...current,
            values: { ...current.values, [field]: value },
          },
        };
      });
    },
    [editingKey],
  );

  const handleResetDimensions = useCallback(() => {
    if (!uploadedPreview || !editingKey) return;
    setDrafts((prev) => {
      const current = prev[editingKey];
      if (!current) return prev;
      return {
        ...prev,
        [editingKey]: {
          ...current,
          values: applyUploadedTemplateImage(current.values, uploadedPreview),
        },
      };
    });
    setErrorMessage(null);
  }, [uploadedPreview, editingKey]);

  const executeTemplateSave = useCallback(
    async (allowOverwrite: boolean) => {
      const activeDraft = editingKey ? effectiveDrafts[editingKey] : undefined;
      if (role !== "admin" || !activeDraft) return;
      const activeConflicts = effectiveConflicts[activeDraft.key] ?? [];
      if (activeConflicts.length > 0 && !allowOverwrite) {
        setErrorMessage(
          "Resolve concurrent field conflicts and confirm overwrite before saving.",
        );
        return;
      }
      const formValues = activeDraft.values;

      const numeric = validateTemplateNumericFields(
        formValues,
        uploadedPreview,
      );
      if (!numeric.ok) {
        setErrorMessage(numeric.message);
        clearStaleFor(activeDraft.key);
        return;
      }

      const { printArea, bleedPx, sortOrder, thicknessMm } = numeric.data;
      const material =
        formValues.material.trim() === "" ? null : formValues.material.trim();
      const sizeId = formValues.sizeId === "" ? null : formValues.sizeId;
      const templateImageKey = formValues.templateImageKey.trim();

      if (activeDraft.key === "new") {
        const parsed = adminTemplateCreateSchema(productId).safeParse({
          sizeId,
          variantLabel: formValues.variantLabel,
          templateImageKey,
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
          clearStaleFor("new");
          return;
        }

        setSaving(true);
        clearFeedback();
        clearStaleFor("new");
        const res = await createAdminTemplate(productId, parsed.data);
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

        onTemplateCreated(res.data);
        setDrafts((prev) => {
          const next = { ...prev };
          delete next.new;
          return next;
        });
        clearPreviewFor("new");
        clearStaleFor("new");
        clearConflictsFor("new");
        setEditingKey(null);
        setSuccessMessage(`Created template "${res.data.variantLabel}".`);
        return;
      }

      const changes = buildTemplatePatchChanges(activeDraft, {
        sizeId,
        variantLabel: formValues.variantLabel,
        templateImageKey,
        printArea,
        bleedPx,
        edgeMode: formValues.edgeMode,
        thicknessMm,
        material,
        sortOrder,
      });

      if (Object.keys(changes).length === 1) {
        clearConflictsFor(activeDraft.key);
        setSuccessMessage("No changes to save.");
        setErrorMessage(null);
        return;
      }

      const parsed = adminTemplatePatchSchema(productId).safeParse(changes);
      if (!parsed.success) {
        setErrorMessage("Please review the template fields and try again.");
        clearStaleFor(activeDraft.key);
        return;
      }

      setSaving(true);
      clearFeedback();
      clearStaleFor(activeDraft.key);
      const res = await updateAdminTemplate(
        productId,
        activeDraft.key,
        parsed.data,
      );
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

      onTemplateUpdated(res.data);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[activeDraft.key];
        return next;
      });
      clearPreviewFor(activeDraft.key);
      clearStaleFor(activeDraft.key);
      clearConflictsFor(activeDraft.key);
      setEditingKey(null);
      setSuccessMessage(`Saved template "${res.data.variantLabel}".`);
    },
    [
      role,
      editingKey,
      effectiveDrafts,
      effectiveConflicts,
      uploadedPreview,
      productId,
      onTemplateCreated,
      onTemplateUpdated,
      clearPreviewFor,
      clearStaleFor,
      clearConflictsFor,
    ],
  );

  const handleSubmit = useCallback(() => {
    void executeTemplateSave(false);
  }, [executeTemplateSave]);

  const handleConfirmOverwrite = useCallback(() => {
    void executeTemplateSave(true);
  }, [executeTemplateSave]);

  const handleToggleArchive = useCallback(
    async (template: AdminTemplate) => {
      if (role !== "admin" || saving) return;
      const draft = drafts[template.id];
      const parsed = adminTemplatePatchSchema(productId).safeParse({
        active: !template.active,
        expectedUpdatedAt: draft?.baseUpdatedAt ?? template.updatedAt,
      });
      if (!parsed.success) return;

      setSaving(true);
      clearFeedback();
      clearStaleFor(template.id);
      const res = await updateAdminTemplate(
        productId,
        template.id,
        parsed.data,
      );
      setSaving(false);

      if (!res.ok) {
        if (res.aborted) return;
        if (res.error.code === "stale_write" && editingKey === template.id) {
          setStaleWriteErrors((prev) => ({
            ...prev,
            [template.id]: res.error.message,
          }));
        } else {
          setErrorMessage(res.error.message);
          setRowStaleWrite(res.error.code === "stale_write");
        }
        return;
      }

      onTemplateUpdated(res.data);
      setDrafts((prev) => applyTemplateReload(prev, [res.data]));
      clearStaleFor(template.id);
      setSuccessMessage(
        res.data.active
          ? `Restored template "${res.data.variantLabel}".`
          : `Archived template "${res.data.variantLabel}".`,
      );
    },
    [
      role,
      saving,
      drafts,
      productId,
      onTemplateUpdated,
      editingKey,
      clearStaleFor,
    ],
  );

  const handleReloadTemplate = useCallback(() => {
    if (editingKey) {
      clearStaleFor(editingKey);
      const server = templates.find((item) => item.id === editingKey);
      const draft = drafts[editingKey];
      if (server && draft && server.updatedAt !== draft.baseUpdatedAt) {
        const found = detectTemplateConflicts(draft, server);
        if (found.length > 0) {
          setFieldConflicts((prev) => ({ ...prev, [editingKey]: found }));
        }
        setDrafts((prev) => applyTemplateReload(prev, [server]));
        setReconcileKey(null);
      } else {
        setReconcileKey(editingKey);
      }
    }
    setErrorMessage(null);
    setRowStaleWrite(false);
    onReload();
  }, [editingKey, templates, drafts, clearStaleFor, onReload]);

  const activeFormValues = editingKey
    ? (effectiveDrafts[editingKey]?.values ?? null)
    : null;
  const activeStaleMessage = editingKey
    ? (staleWriteErrors[editingKey] ?? null)
    : null;
  const activeConflicts = editingKey
    ? (effectiveConflicts[editingKey] ?? [])
    : [];

  return (
    <AdminTemplatesEditorContent
      role={role}
      purchaseMode={purchaseMode}
      sizes={sizes}
      templates={templates}
      editingKey={editingKey}
      formValues={activeFormValues}
      fieldConflicts={activeConflicts}
      uploadedPreview={uploadedPreview}
      selectedFileName={selectedFile?.name ?? null}
      uploading={uploading}
      saving={saving}
      errorMessage={activeStaleMessage ?? errorMessage}
      staleWrite={activeStaleMessage !== null || rowStaleWrite}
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
      onConfirmOverwrite={handleConfirmOverwrite}
      onToggleArchive={handleToggleArchive}
      onReload={handleReloadTemplate}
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
  fieldConflicts = [],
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
  onConfirmOverwrite,
  onToggleArchive,
  onReload,
}: {
  role: "admin" | "staff";
  purchaseMode: PurchaseMode;
  sizes: readonly AdminSize[];
  templates: readonly AdminTemplate[];
  editingKey: string | null;
  formValues: TemplateFormValues | null;
  fieldConflicts?: FieldConflict[];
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
  onConfirmOverwrite?: () => void;
  onToggleArchive: (template: AdminTemplate) => void;
  onReload: () => void;
}) {
  const previewOverlay = computeTemplatePreviewOverlay(
    uploadedPreview,
    formValues,
  );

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

          {fieldConflicts.length > 0 ? (
            <div
              role="alert"
              className="space-y-2 rounded-soft border border-red-900/35 bg-red-50 p-3 text-xs leading-5 text-red-950"
            >
              <p className="font-semibold">
                Concurrent edits conflict on these fields. Save is blocked until
                you confirm overwriting the server values:
              </p>
              <ul className="list-disc space-y-0.5 pl-4">
                {fieldConflicts.map((c) => (
                  <li key={c.field}>
                    <span className="font-medium">{c.field}:</span> yours &quot;
                    {c.localValue}&quot; vs server &quot;{c.serverValue}&quot;
                  </li>
                ))}
              </ul>
              {onConfirmOverwrite ? (
                <button
                  type="button"
                  disabled={saving || uploading}
                  onClick={onConfirmOverwrite}
                  className="min-h-9 rounded-soft border border-red-900/60 bg-white px-3 text-xs font-semibold text-red-950 hover:bg-red-100/60 disabled:opacity-60"
                >
                  Confirm overwrite
                </button>
              ) : null}
            </div>
          ) : null}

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
                      {size.active ? "" : " (Inactive)"}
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
                        {template.active ? "Active" : "Inactive"}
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
