import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { AdminCategory } from "@/server/validators/catalog";

import {
  AdminCategoriesContent,
  applyCategoryReload,
  buildCategoryPatchChanges,
  computeCategoryFieldDiff,
  resolveAfterCategoryArchive,
  resolveArchiveFocusTarget,
  type CategoryEditDraft,
} from "./admin-categories-page";

const TS = "2026-06-15T14:30:00.000Z";
const categories: AdminCategory[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    slug: "canvas-wall-art",
    name: "Canvas & Wall Art",
    description: "Gallery wraps and framed prints",
    sortOrder: 0,
    active: true,
    createdAt: TS,
    updatedAt: TS,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    slug: "personalized-gifts",
    name: "Personalized Gifts",
    description: "Keepsakes",
    sortOrder: 3,
    active: false,
    createdAt: TS,
    updatedAt: TS,
  },
];

describe("AdminCategoriesContent", () => {
  test("renders loading, empty, and error states", () => {
    expect(
      renderToStaticMarkup(
        <AdminCategoriesContent
          role="admin"
          state={{ kind: "loading" }}
          editingId={null}
          formValues={null}
          saving={false}
          errorMessage={null}
          staleWrite={false}
          successMessage={null}
          onRetry={() => undefined}
          onStartEdit={() => undefined}
          onCancelEdit={() => undefined}
          onFieldChange={() => undefined}
          onSubmit={() => undefined}
          onToggleArchive={() => undefined}
        />,
      ),
    ).toContain('aria-busy="true"');

    expect(
      renderToStaticMarkup(
        <AdminCategoriesContent
          role="admin"
          state={{ kind: "loaded", categories: [] }}
          editingId={null}
          formValues={null}
          saving={false}
          errorMessage={null}
          staleWrite={false}
          successMessage={null}
          onRetry={() => undefined}
          onStartEdit={() => undefined}
          onCancelEdit={() => undefined}
          onFieldChange={() => undefined}
          onSubmit={() => undefined}
          onToggleArchive={() => undefined}
        />,
      ),
    ).toContain("No categories returned");
  });

  test("renders fixed category list read-only for staff and editable for admin", () => {
    const staffMarkup = renderToStaticMarkup(
      <AdminCategoriesContent
        role="staff"
        state={{ kind: "loaded", categories }}
        editingId={null}
        formValues={null}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onRetry={() => undefined}
        onStartEdit={() => undefined}
        onCancelEdit={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
      />,
    );
    expect(staffMarkup).toContain("Canvas &amp; Wall Art");
    expect(staffMarkup).toContain("canvas-wall-art");
    expect(staffMarkup).toContain("Archived");
    expect(staffMarkup).toContain("Read-only");
    expect(staffMarkup).not.toContain("Archive category");
    expect(staffMarkup).not.toContain("Create category");

    const adminEditMarkup = renderToStaticMarkup(
      <AdminCategoriesContent
        role="admin"
        state={{ kind: "loaded", categories }}
        editingId={categories[0]?.id ?? null}
        formValues={{
          name: "Canvas & Wall Art",
          description: "Gallery wraps and framed prints",
          sortOrder: "0",
        }}
        saving={false}
        errorMessage="This record was updated elsewhere."
        staleWrite
        successMessage={null}
        onRetry={() => undefined}
        onStartEdit={() => undefined}
        onCancelEdit={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
      />,
    );
    expect(adminEditMarkup).toContain("Save changes");
    expect(adminEditMarkup).toContain("Slug is immutable");
    expect(adminEditMarkup).toContain("Reload latest");
    expect(adminEditMarkup).toContain("Restore");
    expect(adminEditMarkup).toContain("Archive");
  });

  test("reload latest preserves typed edits, refreshes updatedAt, and summarizes server-side changes", () => {
    const [initial, second] = categories;
    if (!initial || !second) throw new Error("Missing test fixtures.");
    const loadedDraft: CategoryEditDraft = {
      id: initial.id,
      baseUpdatedAt: initial.updatedAt,
      baseSnapshot: {
        name: initial.name,
        description: initial.description,
        sortOrder: initial.sortOrder,
        active: initial.active,
      },
      values: {
        name: "My Unsaved Name",
        description: "My Unsaved Description",
        sortOrder: "7",
      },
    };
    const serverLatest: AdminCategory = {
      ...initial,
      name: "Server Renamed Category",
      description: "Server updated description",
      sortOrder: 0,
      updatedAt: "2026-06-15T15:00:00.000Z",
    };

    const diff = computeCategoryFieldDiff(
      loadedDraft.baseSnapshot,
      serverLatest,
    );
    expect(diff).toEqual([
      {
        field: "name",
        from: "Canvas & Wall Art",
        to: "Server Renamed Category",
      },
      {
        field: "description",
        from: "Gallery wraps and framed prints",
        to: "Server updated description",
      },
    ]);

    const nextDrafts = applyCategoryReload({ [initial.id]: loadedDraft }, [
      serverLatest,
      second,
    ]);
    expect(nextDrafts[initial.id]?.values).toEqual({
      name: "My Unsaved Name",
      description: "My Unsaved Description",
      sortOrder: "7",
    });
    expect(nextDrafts[initial.id]?.baseUpdatedAt).toBe(
      "2026-06-15T15:00:00.000Z",
    );
  });

  test("archiving one category leaves another open edit form untouched and failure resets nothing", () => {
    const [catA, catB] = categories;
    if (!catA || !catB) throw new Error("Missing test fixtures.");
    const drafts: Record<string, CategoryEditDraft> = {
      [catA.id]: {
        id: catA.id,
        baseUpdatedAt: catA.updatedAt,
        baseSnapshot: {
          name: catA.name,
          description: catA.description,
          sortOrder: catA.sortOrder,
          active: catA.active,
        },
        values: { name: "Draft A", description: "Desc A", sortOrder: "1" },
      },
      [catB.id]: {
        id: catB.id,
        baseUpdatedAt: catB.updatedAt,
        baseSnapshot: {
          name: catB.name,
          description: catB.description,
          sortOrder: catB.sortOrder,
          active: catB.active,
        },
        values: { name: "Draft B", description: "Desc B", sortOrder: "9" },
      },
    };

    // Archiving catA succeeds: catB draft remains open with entered values intact.
    const afterSuccess = resolveAfterCategoryArchive(drafts, catA.id, true);
    expect(afterSuccess[catA.id]).toBeUndefined();
    expect(afterSuccess[catB.id]?.values).toEqual({
      name: "Draft B",
      description: "Desc B",
      sortOrder: "9",
    });

    // Archive failure does not close or reset either draft.
    const afterFailure = resolveAfterCategoryArchive(drafts, catA.id, false);
    expect(afterFailure).toBe(drafts);
    expect(afterFailure[catA.id]?.values.name).toBe("Draft A");
    expect(afterFailure[catB.id]?.values.name).toBe("Draft B");
  });

  test("renders server-side change summary when reload reports stale field changes", () => {
    const [initial] = categories;
    if (!initial) throw new Error("Missing test fixture.");
    const markup = renderToStaticMarkup(
      <AdminCategoriesContent
        role="admin"
        state={{ kind: "loaded", categories }}
        editingId={initial.id}
        formValues={{
          name: "My Unsaved Name",
          description: "My Unsaved Description",
          sortOrder: "7",
        }}
        serverChanges={{
          [initial.id]: [
            {
              field: "name",
              from: "Canvas & Wall Art",
              to: "Server Renamed Category",
            },
          ],
        }}
        saving={false}
        errorMessage="This record was updated elsewhere."
        staleWrite
        successMessage={null}
        onRetry={() => undefined}
        onStartEdit={() => undefined}
        onCancelEdit={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
      />,
    );
    expect(markup).toContain("Server changes since your version");
    expect(markup).toContain("Server Renamed Category");
    expect(markup).toContain("My Unsaved Name");
  });

  test("gives repeated Edit, Archive, and Restore buttons unique accessible names", () => {
    const markup = renderToStaticMarkup(
      <AdminCategoriesContent
        role="admin"
        state={{ kind: "loaded", categories }}
        editingId={null}
        formValues={null}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onRetry={() => undefined}
        onStartEdit={() => undefined}
        onCancelEdit={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
      />,
    );

    expect(markup).toContain('aria-label="Edit Canvas &amp; Wall Art"');
    expect(markup).toContain('aria-label="Archive Canvas &amp; Wall Art"');
    expect(markup).toContain('aria-label="Edit Personalized Gifts"');
    expect(markup).toContain('aria-label="Restore Personalized Gifts"');
  });

  test("renders explicit archive confirmation step with confirm and cancel controls", () => {
    const [catA] = categories;
    if (!catA) throw new Error("Missing test fixture.");
    const markup = renderToStaticMarkup(
      <AdminCategoriesContent
        role="admin"
        state={{ kind: "loaded", categories }}
        editingId={null}
        formValues={null}
        confirmArchiveId={catA.id}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onRetry={() => undefined}
        onStartEdit={() => undefined}
        onCancelEdit={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
        onConfirmArchive={() => undefined}
        onCancelArchive={() => undefined}
      />,
    );

    expect(markup).toContain("Confirm archive");
    expect(markup).toContain("Cancel archive");
    expect(markup).toContain('role="group"');
    expect(markup).toContain("Archive &quot;Canvas &amp; Wall Art&quot;?");
  });

  test("stale-write reload refreshes untouched fields, preserves user edits, and PATCH omits untouched remote changes", () => {
    const [initial, second] = categories;
    if (!initial || !second) throw new Error("Missing test fixtures.");

    // User edited ONLY name; description and sortOrder remain untouched.
    const draft: CategoryEditDraft = {
      id: initial.id,
      baseUpdatedAt: initial.updatedAt,
      baseSnapshot: {
        name: initial.name,
        description: initial.description,
        sortOrder: initial.sortOrder,
        active: initial.active,
      },
      values: {
        name: "My Edited Name",
        description: initial.description,
        sortOrder: String(initial.sortOrder),
      },
    };

    // Another admin updated description and sortOrder on the server.
    const serverLatest: AdminCategory = {
      ...initial,
      description: "Newer server description",
      sortOrder: 4,
      updatedAt: "2026-06-15T16:00:00.000Z",
    };

    const reloaded = applyCategoryReload({ [initial.id]: draft }, [
      serverLatest,
      second,
    ])[initial.id];
    if (!reloaded) throw new Error("Reloaded draft missing.");

    // Edited field stays intact; untouched fields refresh from server.
    expect(reloaded.values.name).toBe("My Edited Name");
    expect(reloaded.values.description).toBe("Newer server description");
    expect(reloaded.values.sortOrder).toBe("4");
    expect(reloaded.baseUpdatedAt).toBe("2026-06-15T16:00:00.000Z");

    // PATCH contains ONLY name + refreshed expectedUpdatedAt, never stale remote fields.
    const patch = buildCategoryPatchChanges(reloaded, 4);
    expect(patch).toEqual({
      expectedUpdatedAt: "2026-06-15T16:00:00.000Z",
      name: "My Edited Name",
    });
    expect(patch).not.toHaveProperty("description");
    expect(patch).not.toHaveProperty("sortOrder");

    // Reverting name to latest server value removes it from PATCH (no-op).
    const reverted: CategoryEditDraft = {
      ...reloaded,
      values: { ...reloaded.values, name: serverLatest.name },
    };
    expect(buildCategoryPatchChanges(reverted, 4)).toEqual({
      expectedUpdatedAt: "2026-06-15T16:00:00.000Z",
    });
  });

  test("recalculates dirty state against refreshed server values after reload", () => {
    const [initial, second] = categories;
    if (!initial || !second) throw new Error("Missing test fixtures.");

    const draft: CategoryEditDraft = {
      id: initial.id,
      baseUpdatedAt: initial.updatedAt,
      baseSnapshot: {
        name: initial.name,
        description: initial.description,
        sortOrder: initial.sortOrder,
        active: initial.active,
      },
      values: {
        name: "Shared New Name",
        description: "My Edited Desc",
        sortOrder: String(initial.sortOrder),
      },
    };
    // Server already converged on the same name the user typed.
    const serverLatest: AdminCategory = {
      ...initial,
      name: "Shared New Name",
      updatedAt: "2026-06-15T16:10:00.000Z",
    };

    const reloaded = applyCategoryReload({ [initial.id]: draft }, [
      serverLatest,
      second,
    ])[initial.id];
    if (!reloaded) throw new Error("Reloaded draft missing.");

    expect(buildCategoryPatchChanges(reloaded, serverLatest.sortOrder)).toEqual(
      {
        expectedUpdatedAt: "2026-06-15T16:10:00.000Z",
        description: "My Edited Desc",
      },
    );
  });

  test("renders stale-write banner only inside the affected category form and isolates open forms", () => {
    const [catA, catB] = categories;
    if (!catA || !catB) throw new Error("Missing test fixtures.");

    const drafts: Record<string, CategoryEditDraft> = {
      [catA.id]: {
        id: catA.id,
        baseUpdatedAt: catA.updatedAt,
        baseSnapshot: {
          name: catA.name,
          description: catA.description,
          sortOrder: catA.sortOrder,
          active: catA.active,
        },
        values: {
          name: "Draft A",
          description: catA.description,
          sortOrder: String(catA.sortOrder),
        },
      },
      [catB.id]: {
        id: catB.id,
        baseUpdatedAt: catB.updatedAt,
        baseSnapshot: {
          name: catB.name,
          description: catB.description,
          sortOrder: catB.sortOrder,
          active: catB.active,
        },
        values: {
          name: "Draft B",
          description: catB.description,
          sortOrder: String(catB.sortOrder),
        },
      },
    };

    const markup = renderToStaticMarkup(
      <AdminCategoriesContent
        role="admin"
        state={{ kind: "loaded", categories }}
        drafts={drafts}
        staleWriteErrors={{ [catA.id]: "Cat A was updated elsewhere." }}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onRetry={() => undefined}
        onStartEdit={() => undefined}
        onCancelEdit={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
      />,
    );

    const matches = markup.match(/Cat A was updated elsewhere\./g) ?? [];
    expect(matches).toHaveLength(1);
    const catAIdx = markup.indexOf("Draft A");
    const staleIdx = markup.indexOf("Cat A was updated elsewhere.");
    const catBIdx = markup.indexOf("Draft B");
    // Stale banner must appear inside catA's form (before catB's card), not globally before catA.
    expect(staleIdx).toBeGreaterThan(markup.indexOf("canvas-wall-art"));
    expect(staleIdx).toBeLessThan(catBIdx);
    expect(catAIdx).toBeGreaterThan(staleIdx);
    expect(markup).not.toContain("Cat B was updated elsewhere.");
  });

  test("resolves archive confirmation focus movement and restoration targets", () => {
    expect(resolveArchiveFocusTarget("open", "cat-1")).toEqual({
      kind: "confirmArchiveButton",
      id: "cat-1",
    });
    expect(resolveArchiveFocusTarget("cancel", "cat-1")).toEqual({
      kind: "archiveToggleButton",
      id: "cat-1",
    });
    expect(resolveArchiveFocusTarget("archived", "cat-1")).toEqual({
      kind: "archiveToggleButton",
      id: "cat-1",
    });
  });
});
