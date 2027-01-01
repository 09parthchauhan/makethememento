"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import {
  adminCategoryPatchSchema,
  type AdminCategory,
} from "@/server/validators/catalog";

import {
  AdminBadge,
  AdminEmptyState,
  AdminErrorBanner,
  AdminLoadingState,
  AdminSuccessBanner,
} from "../admin-feedback";
import { AdminTimestamp } from "../admin-timestamp";
import { listAdminCategories, updateAdminCategory } from "./admin-api-client";
import {
  normalizeDescription,
  parseRequiredInteger,
  type FieldConflict,
} from "./admin-format";

export type CategoryFormValues = {
  name: string;
  description: string;
  sortOrder: string;
};

export type CategorySnapshot = {
  name: string;
  description: string;
  sortOrder: number;
  active: boolean;
};

export type CategoryDirtyFields = {
  name: boolean;
  description: boolean;
  sortOrder: boolean;
};

export type CategoryEditDraft = {
  id: string;
  baseUpdatedAt: string;
  baseSnapshot: CategorySnapshot;
  values: CategoryFormValues;
  dirtyFields?: CategoryDirtyFields;
};

function computeCategoryDirtyFields(
  values: CategoryFormValues,
  snapshot: CategorySnapshot,
): CategoryDirtyFields {
  return {
    name: values.name !== snapshot.name,
    description:
      normalizeDescription(values.description) !== snapshot.description,
    sortOrder: values.sortOrder.trim() !== String(snapshot.sortOrder),
  };
}

/**
 * Builds a minimal PATCH payload containing only fields genuinely changed
 * relative to the draft's latest refreshed baseSnapshot.
 */
export function buildCategoryPatchChanges(
  draft: CategoryEditDraft,
  sortOrderNum: number,
): Record<string, unknown> {
  const normalizedDesc = normalizeDescription(draft.values.description);
  const changes: Record<string, unknown> = {
    expectedUpdatedAt: draft.baseUpdatedAt,
  };
  if (draft.values.name !== draft.baseSnapshot.name) {
    changes.name = draft.values.name;
  }
  if (normalizedDesc !== draft.baseSnapshot.description) {
    changes.description = normalizedDesc;
  }
  if (sortOrderNum !== draft.baseSnapshot.sortOrder) {
    changes.sortOrder = sortOrderNum;
  }
  return changes;
}

export function detectCategoryConflicts(
  draft: CategoryEditDraft,
  server: AdminCategory,
): FieldConflict[] {
  const conflicts: FieldConflict[] = [];
  const prev = draft.baseSnapshot;
  const dirty =
    draft.dirtyFields ?? computeCategoryDirtyFields(draft.values, prev);
  if (
    dirty.name &&
    prev.name !== server.name &&
    draft.values.name !== server.name
  ) {
    conflicts.push({
      field: "Name",
      localValue: draft.values.name,
      serverValue: server.name,
    });
  }
  const normalizedLocalDesc = normalizeDescription(draft.values.description);
  if (
    dirty.description &&
    prev.description !== server.description &&
    normalizedLocalDesc !== server.description
  ) {
    conflicts.push({
      field: "Description",
      localValue: normalizedLocalDesc || "(empty)",
      serverValue: server.description || "(empty)",
    });
  }
  if (
    dirty.sortOrder &&
    prev.sortOrder !== server.sortOrder &&
    draft.values.sortOrder.trim() !== String(server.sortOrder)
  ) {
    conflicts.push({
      field: "Sort order",
      localValue: draft.values.sortOrder,
      serverValue: String(server.sortOrder),
    });
  }
  return conflicts;
}

export type CategoryFieldChange = {
  field: keyof CategorySnapshot;
  from: string;
  to: string;
};

export function computeCategoryFieldDiff(
  base: CategorySnapshot,
  server: AdminCategory,
): CategoryFieldChange[] {
  const changes: CategoryFieldChange[] = [];
  if (base.name !== server.name) {
    changes.push({ field: "name", from: base.name, to: server.name });
  }
  if (base.description !== server.description) {
    changes.push({
      field: "description",
      from: base.description,
      to: server.description,
    });
  }
  if (base.sortOrder !== server.sortOrder) {
    changes.push({
      field: "sortOrder",
      from: String(base.sortOrder),
      to: String(server.sortOrder),
    });
  }
  if (base.active !== server.active) {
    changes.push({
      field: "active",
      from: base.active ? "Active" : "Inactive",
      to: server.active ? "Active" : "Inactive",
    });
  }
  return changes;
}

/**
 * Refreshes each open draft's concurrency token, base snapshot, and untouched
 * fields from the latest server list while preserving fields the user edited.
 * Dirty flags are recalculated relative to the refreshed server snapshot.
 */
export function applyCategoryReload(
  drafts: Record<string, CategoryEditDraft>,
  latestCategories: readonly AdminCategory[],
): Record<string, CategoryEditDraft> {
  const byId = new Map(latestCategories.map((item) => [item.id, item]));
  const next: Record<string, CategoryEditDraft> = {};
  for (const [id, draft] of Object.entries(drafts)) {
    const server = byId.get(id);
    if (!server) {
      next[id] = draft;
      continue;
    }
    const priorDirty =
      draft.dirtyFields ??
      computeCategoryDirtyFields(draft.values, draft.baseSnapshot);
    const nextSnapshot: CategorySnapshot = {
      name: server.name,
      description: server.description,
      sortOrder: server.sortOrder,
      active: server.active,
    };
    const nextValues: CategoryFormValues = {
      name: priorDirty.name ? draft.values.name : server.name,
      description: priorDirty.description
        ? draft.values.description
        : server.description,
      sortOrder: priorDirty.sortOrder
        ? draft.values.sortOrder
        : String(server.sortOrder),
    };
    next[id] = {
      ...draft,
      baseUpdatedAt: server.updatedAt,
      baseSnapshot: nextSnapshot,
      values: nextValues,
      dirtyFields: computeCategoryDirtyFields(nextValues, nextSnapshot),
    };
  }
  return next;
}

/**
 * Removes only the archived category's draft on success; leaves all other open
 * edit forms intact, and changes nothing on failure.
 */
export function resolveAfterCategoryArchive(
  drafts: Record<string, CategoryEditDraft>,
  categoryId: string,
  succeeded: boolean,
): Record<string, CategoryEditDraft> {
  if (!succeeded || !(categoryId in drafts)) return drafts;
  const next: Record<string, CategoryEditDraft> = {};
  for (const [id, draft] of Object.entries(drafts)) {
    if (id !== categoryId) next[id] = draft;
  }
  return next;
}

export type CategoryFocusTarget =
  | { kind: "input"; id: string }
  | { kind: "editButton"; id: string }
  | { kind: "confirmArchiveButton"; id: string }
  | { kind: "archiveToggleButton"; id: string };

export function resolveArchiveFocusTarget(
  action: "open" | "cancel" | "archived",
  categoryId: string,
): CategoryFocusTarget {
  return action === "open"
    ? { kind: "confirmArchiveButton", id: categoryId }
    : { kind: "archiveToggleButton", id: categoryId };
}

export type AdminCategoriesState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "loaded"; categories: AdminCategory[] };

export function AdminCategoriesPage({ role }: { role: "admin" | "staff" }) {
  const [reloadCount, setReloadCount] = useState(0);
  const [result, setResult] = useState<{
    key: number;
    state: Exclude<AdminCategoriesState, { kind: "loading" }>;
  } | null>(null);
  const [editState, setEditState] = useState<{
    drafts: Record<string, CategoryEditDraft>;
    serverChanges: Record<string, CategoryFieldChange[]>;
    conflicts: Record<string, FieldConflict[]>;
  }>({ drafts: {}, serverChanges: {}, conflicts: {} });
  const { drafts, serverChanges, conflicts } = editState;
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null);
  const [staleWriteErrors, setStaleWriteErrors] = useState<
    Record<string, string>
  >({});
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const activeReqRef = useRef(0);
  const editButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const editInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const archiveToggleRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const confirmArchiveRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef<CategoryFocusTarget | null>(null);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    pendingFocusRef.current = null;
    if (pending.kind === "input") {
      editInputRefs.current.get(pending.id)?.focus();
    } else if (pending.kind === "editButton") {
      editButtonRefs.current.get(pending.id)?.focus();
    } else if (pending.kind === "confirmArchiveButton") {
      confirmArchiveRefs.current.get(pending.id)?.focus();
    } else {
      archiveToggleRefs.current.get(pending.id)?.focus();
    }
  }, [drafts, confirmArchiveId, result]);

  useEffect(() => {
    const controller = new AbortController();
    const requestId = activeReqRef.current + 1;
    activeReqRef.current = requestId;

    void listAdminCategories({ signal: controller.signal }).then((res) => {
      if (controller.signal.aborted || activeReqRef.current !== requestId) {
        return;
      }
      if (!res.ok) {
        if (res.aborted) return;
        setResult({
          key: reloadCount,
          state: { kind: "error", message: res.error.message },
        });
        return;
      }
      setEditState((current) => {
        const nextChanges = { ...current.serverChanges };
        const nextConflicts = { ...current.conflicts };
        for (const cat of res.data) {
          const draft = current.drafts[cat.id];
          if (!draft) continue;
          const changed = computeCategoryFieldDiff(draft.baseSnapshot, cat);
          if (changed.length > 0) nextChanges[cat.id] = changed;
          const foundConflicts = detectCategoryConflicts(draft, cat);
          if (foundConflicts.length > 0) {
            nextConflicts[cat.id] = foundConflicts;
          }
        }
        return {
          drafts: applyCategoryReload(current.drafts, res.data),
          serverChanges: nextChanges,
          conflicts: nextConflicts,
        };
      });
      setResult({
        key: reloadCount,
        state: { kind: "loaded", categories: res.data },
      });
    });

    return () => controller.abort();
  }, [reloadCount]);

  const clearStaleError = useCallback((categoryId: string) => {
    setStaleWriteErrors((prev) => {
      if (!(categoryId in prev)) return prev;
      const next = { ...prev };
      delete next[categoryId];
      return next;
    });
  }, []);

  const handleRetry = useCallback(() => {
    setErrorMessage(null);
    setStaleWriteErrors({});
    setSuccessMessage(null);
    setReloadCount((count) => count + 1);
  }, []);

  const handleReloadCategory = useCallback(
    (categoryId: string) => {
      setErrorMessage(null);
      clearStaleError(categoryId);
      setSuccessMessage(null);
      setReloadCount((count) => count + 1);
    },
    [clearStaleError],
  );

  const replaceCategory = useCallback((updated: AdminCategory) => {
    setResult((current) => {
      if (!current || current.state.kind !== "loaded") return current;
      return {
        key: current.key,
        state: {
          kind: "loaded",
          categories: current.state.categories.map((item) =>
            item.id === updated.id ? updated : item,
          ),
        },
      };
    });
  }, []);

  const handleStartEdit = useCallback(
    (category: AdminCategory) => {
      pendingFocusRef.current = { kind: "input", id: category.id };
      setEditState((prev) => {
        const nextChanges = { ...prev.serverChanges };
        delete nextChanges[category.id];
        const nextConflicts = { ...prev.conflicts };
        delete nextConflicts[category.id];
        return {
          drafts: {
            ...prev.drafts,
            [category.id]: {
              id: category.id,
              baseUpdatedAt: category.updatedAt,
              baseSnapshot: {
                name: category.name,
                description: category.description,
                sortOrder: category.sortOrder,
                active: category.active,
              },
              values: {
                name: category.name,
                description: category.description,
                sortOrder: String(category.sortOrder),
              },
              dirtyFields: {
                name: false,
                description: false,
                sortOrder: false,
              },
            },
          },
          serverChanges: nextChanges,
          conflicts: nextConflicts,
        };
      });
      clearStaleError(category.id);
      setErrorMessage(null);
      setSuccessMessage(null);
    },
    [clearStaleError],
  );

  const handleCancelEdit = useCallback(
    (categoryId: string) => {
      pendingFocusRef.current = { kind: "editButton", id: categoryId };
      setEditState((prev) => {
        const nextDrafts = { ...prev.drafts };
        delete nextDrafts[categoryId];
        const nextChanges = { ...prev.serverChanges };
        delete nextChanges[categoryId];
        const nextConflicts = { ...prev.conflicts };
        delete nextConflicts[categoryId];
        return {
          drafts: nextDrafts,
          serverChanges: nextChanges,
          conflicts: nextConflicts,
        };
      });
      clearStaleError(categoryId);
      setErrorMessage(null);
    },
    [clearStaleError],
  );

  const handleFieldChange = useCallback(
    (categoryId: string, field: keyof CategoryFormValues, value: string) => {
      setEditState((prev) => {
        const draft = prev.drafts[categoryId];
        if (!draft) return prev;
        const nextValues = { ...draft.values, [field]: value };
        return {
          ...prev,
          drafts: {
            ...prev.drafts,
            [categoryId]: {
              ...draft,
              values: nextValues,
              dirtyFields: computeCategoryDirtyFields(
                nextValues,
                draft.baseSnapshot,
              ),
            },
          },
        };
      });
    },
    [],
  );

  const executeCategorySave = useCallback(
    async (category: AdminCategory, allowOverwrite: boolean) => {
      const draft = drafts[category.id];
      if (role !== "admin" || !draft) return;
      const categoryConflicts = conflicts[category.id] ?? [];
      if (categoryConflicts.length > 0 && !allowOverwrite) {
        setErrorMessage(
          "Resolve concurrent field conflicts and confirm overwrite before saving.",
        );
        return;
      }
      const formValues = draft.values;
      const sortOrderResult = parseRequiredInteger(
        formValues.sortOrder,
        "Sort order",
        0,
        10000,
      );
      if (!sortOrderResult.ok) {
        setErrorMessage(sortOrderResult.message);
        return;
      }
      const sortOrderNum = sortOrderResult.value;

      const changes = buildCategoryPatchChanges(draft, sortOrderNum);

      if (Object.keys(changes).length === 1) {
        setSuccessMessage("No changes to save.");
        setErrorMessage(null);
        return;
      }

      const parsed = adminCategoryPatchSchema.safeParse(changes);
      if (!parsed.success) {
        setErrorMessage(
          "Please check category name (1–120 chars, no < or >), description (up to 2000 chars / 6000 bytes), and sort order (0–10000).",
        );
        return;
      }

      setSaving(true);
      setErrorMessage(null);
      clearStaleError(category.id);
      setSuccessMessage(null);

      const res = await updateAdminCategory(category.id, parsed.data);
      setSaving(false);

      if (!res.ok) {
        if (res.aborted) return;
        if (res.error.code === "stale_write") {
          setStaleWriteErrors((prev) => ({
            ...prev,
            [category.id]: res.error.message,
          }));
        } else {
          setErrorMessage(res.error.message);
        }
        return;
      }

      replaceCategory(res.data);
      clearStaleError(category.id);
      pendingFocusRef.current = { kind: "editButton", id: category.id };
      setEditState((prev) => {
        const nextChanges = { ...prev.serverChanges };
        delete nextChanges[category.id];
        const nextConflicts = { ...prev.conflicts };
        delete nextConflicts[category.id];
        return {
          drafts: resolveAfterCategoryArchive(prev.drafts, category.id, true),
          serverChanges: nextChanges,
          conflicts: nextConflicts,
        };
      });
      setSuccessMessage(`Saved "${res.data.name}".`);
    },
    [role, drafts, conflicts, replaceCategory, clearStaleError],
  );

  const handleSubmit = useCallback(
    (category: AdminCategory) => {
      void executeCategorySave(category, false);
    },
    [executeCategorySave],
  );

  const handleConfirmOverwrite = useCallback(
    (category: AdminCategory) => {
      void executeCategorySave(category, true);
    },
    [executeCategorySave],
  );

  const executeToggleArchive = useCallback(
    async (category: AdminCategory) => {
      if (role !== "admin") return;
      const nextActive = !category.active;
      const draft = drafts[category.id];
      const parsed = adminCategoryPatchSchema.safeParse({
        active: nextActive,
        expectedUpdatedAt: draft?.baseUpdatedAt ?? category.updatedAt,
      });
      if (!parsed.success) {
        setErrorMessage("Could not prepare category status update.");
        return;
      }

      setSaving(true);
      setErrorMessage(null);
      clearStaleError(category.id);
      setSuccessMessage(null);

      const res = await updateAdminCategory(category.id, parsed.data);
      setSaving(false);

      if (!res.ok) {
        if (res.aborted) return;
        pendingFocusRef.current = resolveArchiveFocusTarget(
          "cancel",
          category.id,
        );
        setConfirmArchiveId(null);
        if (res.error.code === "stale_write") {
          setStaleWriteErrors((prev) => ({
            ...prev,
            [category.id]: res.error.message,
          }));
        } else {
          setErrorMessage(res.error.message);
        }
        return;
      }

      replaceCategory(res.data);
      clearStaleError(category.id);
      pendingFocusRef.current = resolveArchiveFocusTarget(
        "archived",
        category.id,
      );
      setConfirmArchiveId(null);
      setEditState((prev) => {
        const nextChanges = { ...prev.serverChanges };
        delete nextChanges[category.id];
        const nextConflicts = { ...prev.conflicts };
        delete nextConflicts[category.id];
        return {
          drafts: resolveAfterCategoryArchive(prev.drafts, category.id, true),
          serverChanges: nextChanges,
          conflicts: nextConflicts,
        };
      });
      setSuccessMessage(
        nextActive
          ? `Restored "${res.data.name}".`
          : `Archived "${res.data.name}".`,
      );
    },
    [role, drafts, replaceCategory, clearStaleError],
  );

  const handleToggleArchive = useCallback(
    (category: AdminCategory) => {
      if (category.active) {
        pendingFocusRef.current = resolveArchiveFocusTarget(
          "open",
          category.id,
        );
        setConfirmArchiveId(category.id);
        setErrorMessage(null);
        return;
      }
      void executeToggleArchive(category);
    },
    [executeToggleArchive],
  );

  const handleCancelArchive = useCallback((categoryId: string) => {
    pendingFocusRef.current = resolveArchiveFocusTarget("cancel", categoryId);
    setConfirmArchiveId(null);
  }, []);

  const registerEditButton = useCallback(
    (id: string, element: HTMLButtonElement | null) => {
      if (element) editButtonRefs.current.set(id, element);
      else editButtonRefs.current.delete(id);
    },
    [],
  );

  const registerEditInput = useCallback(
    (id: string, element: HTMLInputElement | null) => {
      if (element) editInputRefs.current.set(id, element);
      else editInputRefs.current.delete(id);
    },
    [],
  );

  const registerArchiveToggle = useCallback(
    (id: string, element: HTMLButtonElement | null) => {
      if (element) archiveToggleRefs.current.set(id, element);
      else archiveToggleRefs.current.delete(id);
    },
    [],
  );

  const registerConfirmArchiveButton = useCallback(
    (id: string, element: HTMLButtonElement | null) => {
      if (element) confirmArchiveRefs.current.set(id, element);
      else confirmArchiveRefs.current.delete(id);
    },
    [],
  );

  const viewState: AdminCategoriesState =
    result && result.key === reloadCount ? result.state : { kind: "loading" };

  return (
    <AdminCategoriesContent
      role={role}
      state={viewState}
      drafts={drafts}
      serverChanges={serverChanges}
      fieldConflicts={conflicts}
      staleWriteErrors={staleWriteErrors}
      confirmArchiveId={confirmArchiveId}
      saving={saving}
      errorMessage={errorMessage}
      staleWrite={false}
      successMessage={successMessage}
      onRetry={handleRetry}
      onReloadCategory={handleReloadCategory}
      onStartEdit={handleStartEdit}
      onCancelEdit={handleCancelEdit}
      onFieldChange={handleFieldChange}
      onSubmit={handleSubmit}
      onConfirmOverwrite={handleConfirmOverwrite}
      onToggleArchive={handleToggleArchive}
      onConfirmArchive={executeToggleArchive}
      onCancelArchive={handleCancelArchive}
      onRegisterEditButton={registerEditButton}
      onRegisterEditInput={registerEditInput}
      onRegisterArchiveToggle={registerArchiveToggle}
      onRegisterConfirmArchiveButton={registerConfirmArchiveButton}
    />
  );
}

export function AdminCategoriesContent({
  role,
  state,
  editingId = null,
  formValues = null,
  drafts,
  serverChanges = {},
  fieldConflicts = {},
  staleWriteErrors = {},
  confirmArchiveId = null,
  saving,
  errorMessage,
  staleWrite,
  successMessage,
  onRetry,
  onReloadCategory,
  onStartEdit,
  onCancelEdit,
  onFieldChange,
  onSubmit,
  onConfirmOverwrite,
  onToggleArchive,
  onConfirmArchive,
  onCancelArchive,
  onRegisterEditButton,
  onRegisterEditInput,
  onRegisterArchiveToggle,
  onRegisterConfirmArchiveButton,
}: {
  role: "admin" | "staff";
  state: AdminCategoriesState;
  editingId?: string | null;
  formValues?: CategoryFormValues | null;
  drafts?: Record<string, CategoryEditDraft>;
  serverChanges?: Record<string, CategoryFieldChange[]>;
  fieldConflicts?: Record<string, FieldConflict[]>;
  staleWriteErrors?: Record<string, string>;
  confirmArchiveId?: string | null;
  saving: boolean;
  errorMessage: string | null;
  staleWrite: boolean;
  successMessage: string | null;
  onRetry: () => void;
  onReloadCategory?: (categoryId: string) => void;
  onStartEdit: (category: AdminCategory) => void;
  onCancelEdit: (categoryId: string) => void;
  onFieldChange: (
    categoryId: string,
    field: keyof CategoryFormValues,
    value: string,
  ) => void;
  onSubmit: (category: AdminCategory) => void;
  onConfirmOverwrite?: (category: AdminCategory) => void;
  onToggleArchive: (category: AdminCategory) => void;
  onConfirmArchive?: (category: AdminCategory) => void;
  onCancelArchive?: (categoryId: string) => void;
  onRegisterEditButton?: (
    id: string,
    element: HTMLButtonElement | null,
  ) => void;
  onRegisterEditInput?: (id: string, element: HTMLInputElement | null) => void;
  onRegisterArchiveToggle?: (
    id: string,
    element: HTMLButtonElement | null,
  ) => void;
  onRegisterConfirmArchiveButton?: (
    id: string,
    element: HTMLButtonElement | null,
  ) => void;
}) {
  return (
    <div className="space-y-6">
      <header className="border-b border-brand-camel/35 pb-5">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-chocolate/65">
          Catalogue
        </p>
        <h1 className="mt-2 font-display text-4xl leading-tight text-brand-chocolate sm:text-5xl">
          Categories
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-brand-chocolate/75">
          The four fixed launch categories. Category creation is deferred in
          Phase 2a and slugs are immutable.
          {role === "staff" ? " Read-only staff access." : ""}
        </p>
      </header>

      {successMessage ? <AdminSuccessBanner message={successMessage} /> : null}
      {errorMessage ? (
        <AdminErrorBanner
          message={errorMessage}
          onRetry={staleWrite ? onRetry : undefined}
          retryLabel={staleWrite ? "Reload latest" : "Try again"}
        />
      ) : null}

      {state.kind === "loading" ? (
        <AdminLoadingState label="Loading categories…" />
      ) : state.kind === "error" ? (
        <AdminErrorBanner message={state.message} onRetry={onRetry} />
      ) : state.categories.length === 0 ? (
        <AdminEmptyState
          title="No categories returned"
          message="The server returned an empty category list."
        />
      ) : (
        <ul className="space-y-4">
          {state.categories.map((category) => {
            const activeDraftValues =
              drafts?.[category.id]?.values ??
              (editingId === category.id ? formValues : null);
            const isEditing = role === "admin" && activeDraftValues !== null;
            const changedFields = serverChanges[category.id] ?? [];
            const categoryConflicts = fieldConflicts[category.id] ?? [];
            const cardStaleError = staleWriteErrors[category.id] ?? null;
            return (
              <li
                key={category.id}
                className="rounded-panel border border-brand-camel/45 bg-brand-white p-5 sm:p-6"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="font-display text-2xl text-brand-chocolate">
                        {category.name}
                      </h2>
                      <AdminBadge
                        tone={category.active ? "active" : "archived"}
                      >
                        {category.active ? "Active" : "Archived"}
                      </AdminBadge>
                    </div>
                    <p className="mt-1 font-mono text-xs text-brand-chocolate/65">
                      {category.slug} · Sort order {category.sortOrder}
                    </p>
                    <p className="mt-2 whitespace-pre-line text-sm leading-6 text-brand-chocolate/80">
                      {category.description || "No description"}
                    </p>
                    <p className="mt-2 text-xs text-brand-chocolate/60">
                      Updated <AdminTimestamp isoString={category.updatedAt} />
                    </p>
                  </div>

                  {role === "admin" ? (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <button
                        ref={(el) => onRegisterEditButton?.(category.id, el)}
                        type="button"
                        disabled={saving}
                        aria-label={`Edit ${category.name}`}
                        onClick={() => onStartEdit(category)}
                        className="min-h-10 rounded-soft border border-brand-chocolate px-4 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/60 disabled:opacity-60"
                      >
                        Edit
                      </button>
                      <button
                        ref={(el) => onRegisterArchiveToggle?.(category.id, el)}
                        type="button"
                        disabled={saving}
                        aria-label={`${category.active ? "Archive" : "Restore"} ${category.name}`}
                        onClick={() => onToggleArchive(category)}
                        className="min-h-10 rounded-soft border border-brand-camel/70 px-4 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/40 disabled:opacity-60"
                      >
                        {category.active ? "Archive" : "Restore"}
                      </button>
                    </div>
                  ) : null}
                </div>

                {role === "admin" && !isEditing && cardStaleError ? (
                  <div className="mt-4">
                    <AdminErrorBanner
                      message={cardStaleError}
                      onRetry={() =>
                        onReloadCategory
                          ? onReloadCategory(category.id)
                          : onRetry()
                      }
                      retryLabel="Reload latest"
                    />
                  </div>
                ) : null}

                {role === "admin" &&
                category.active &&
                confirmArchiveId === category.id ? (
                  <div
                    role="group"
                    aria-label={`Confirm archiving ${category.name}`}
                    className="mt-4 flex flex-col gap-3 rounded-soft border border-amber-700/40 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <p>
                      Archive &quot;{category.name}&quot;? Categories with
                      active products cannot be archived.
                    </p>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <button
                        ref={(el) =>
                          onRegisterConfirmArchiveButton?.(category.id, el)
                        }
                        type="button"
                        disabled={saving}
                        aria-label={`Confirm archive ${category.name}`}
                        onClick={() => onConfirmArchive?.(category)}
                        className="min-h-10 rounded-soft bg-brand-chocolate px-4 text-xs font-semibold text-brand-white hover:bg-[#74421f] disabled:opacity-60"
                      >
                        Confirm archive
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        aria-label={`Cancel archive ${category.name}`}
                        onClick={() => onCancelArchive?.(category.id)}
                        className="min-h-10 rounded-soft border border-brand-camel/70 bg-white px-4 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/40 disabled:opacity-60"
                      >
                        Cancel archive
                      </button>
                    </div>
                  </div>
                ) : null}

                {isEditing && activeDraftValues ? (
                  <form
                    className="mt-5 space-y-4 border-t border-brand-camel/30 pt-5"
                    onSubmit={(event: FormEvent<HTMLFormElement>) => {
                      event.preventDefault();
                      onSubmit(category);
                    }}
                  >
                    {cardStaleError ? (
                      <AdminErrorBanner
                        message={cardStaleError}
                        onRetry={() =>
                          onReloadCategory
                            ? onReloadCategory(category.id)
                            : onRetry()
                        }
                        retryLabel="Reload latest"
                      />
                    ) : null}
                    {categoryConflicts.length > 0 ? (
                      <div
                        role="alert"
                        className="space-y-2 rounded-soft border border-red-900/35 bg-red-50 p-3 text-xs leading-5 text-red-950"
                      >
                        <p className="font-semibold">
                          Concurrent edits conflict on these fields. Save is
                          blocked until you confirm overwriting the server
                          values:
                        </p>
                        <ul className="list-disc space-y-0.5 pl-4">
                          {categoryConflicts.map((c) => (
                            <li key={c.field}>
                              <span className="font-medium">{c.field}:</span>{" "}
                              yours &quot;{c.localValue}&quot; vs server &quot;
                              {c.serverValue}&quot;
                            </li>
                          ))}
                        </ul>
                        {onConfirmOverwrite ? (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => onConfirmOverwrite(category)}
                            className="min-h-9 rounded-soft border border-red-900/60 bg-white px-3 text-xs font-semibold text-red-950 hover:bg-red-100/60 disabled:opacity-60"
                          >
                            Confirm overwrite
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {changedFields.length > 0 ? (
                      <div
                        role="note"
                        className="rounded-soft border border-amber-700/40 bg-amber-50 p-3 text-xs leading-5 text-amber-950"
                      >
                        <p className="font-semibold">
                          Server changes since your version (your edits were
                          kept):
                        </p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {changedFields.map((change) => (
                            <li key={change.field}>
                              <span className="font-medium capitalize">
                                {change.field}:
                              </span>{" "}
                              {change.from || "(empty)"} →{" "}
                              {change.to || "(empty)"}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    <p className="text-xs text-brand-chocolate/65">
                      Slug is immutable (<code>{category.slug}</code>).
                    </p>
                    <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
                      <label className="block text-sm font-medium text-brand-chocolate">
                        Name
                        <input
                          ref={(el) => onRegisterEditInput?.(category.id, el)}
                          type="text"
                          required
                          maxLength={120}
                          value={activeDraftValues.name}
                          onChange={(event) =>
                            onFieldChange(
                              category.id,
                              "name",
                              event.currentTarget.value,
                            )
                          }
                          className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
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
                          value={activeDraftValues.sortOrder}
                          onChange={(event) =>
                            onFieldChange(
                              category.id,
                              "sortOrder",
                              event.currentTarget.value,
                            )
                          }
                          className="mt-1.5 min-h-11 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 text-sm font-normal text-brand-chocolate"
                        />
                      </label>
                    </div>

                    <label className="block text-sm font-medium text-brand-chocolate">
                      Description
                      <textarea
                        rows={3}
                        maxLength={2000}
                        value={activeDraftValues.description}
                        onChange={(event) =>
                          onFieldChange(
                            category.id,
                            "description",
                            event.currentTarget.value,
                          )
                        }
                        className="mt-1.5 w-full rounded-soft border border-brand-camel/60 bg-brand-white px-3 py-2 text-sm font-normal text-brand-chocolate"
                      />
                    </label>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="submit"
                        disabled={saving}
                        className="min-h-11 rounded-soft bg-brand-chocolate px-5 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:cursor-wait disabled:opacity-70"
                      >
                        {saving ? "Saving…" : "Save changes"}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => onCancelEdit(category.id)}
                        className="min-h-11 rounded-soft border border-brand-camel/70 px-5 text-sm font-semibold text-brand-chocolate hover:bg-brand-papaya/40 disabled:opacity-60"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
