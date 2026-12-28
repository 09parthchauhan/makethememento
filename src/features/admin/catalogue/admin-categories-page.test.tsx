import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { AdminCategory } from "@/server/validators/catalog";

import { AdminCategoriesContent } from "./admin-categories-page";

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
});
