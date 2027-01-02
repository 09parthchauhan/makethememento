import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { AdminSize } from "@/server/validators/catalog";

import {
  AdminSizesEditorContent,
  applySizeReload,
  buildSizePatchChanges,
  canMutateSizes,
  sizeToDraft,
  validateSizeDimensions,
} from "./admin-sizes-editor";

const TS = "2026-06-15T14:30:00.000Z";
const sampleSize: AdminSize = {
  id: "00000000-0000-4000-8000-000000000003",
  label: "12 x 16 in",
  widthIn: 12,
  heightIn: 16,
  priceUsdCents: 6600,
  compareAtPriceUsdCents: 10000,
  currency: "USD",
  attributes: { finish: "Matte" },
  sortOrder: 0,
  active: true,
  createdAt: TS,
  updatedAt: TS,
};

describe("AdminSizesEditorContent", () => {
  test("renders read-only sizes with authoritative USD prices and integer discount for staff", () => {
    const markup = renderToStaticMarkup(
      <AdminSizesEditorContent
        role="staff"
        purchaseMode="buy"
        compareAtEnabled
        sizes={[sampleSize]}
        editingKey={null}
        formValues={null}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onStartCreate={() => undefined}
        onStartEdit={() => undefined}
        onCancel={() => undefined}
        onFieldChange={() => undefined}
        onAttributeChange={() => undefined}
        onAddAttribute={() => undefined}
        onRemoveAttribute={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
        onReload={() => undefined}
      />,
    );

    expect(markup).toContain("12 x 16 in");
    expect(markup).toContain("$66.00");
    expect(markup).toContain("$100.00");
    expect(markup).toContain("34% off");
    expect(markup).toContain("finish: Matte");
    expect(markup).not.toContain("Add size");
    expect(markup).not.toContain("Archive");
  });

  test("hides sizes, prices, and edit/restore controls completely for quote products", () => {
    const markup = renderToStaticMarkup(
      <AdminSizesEditorContent
        role="admin"
        purchaseMode="quote"
        compareAtEnabled={false}
        sizes={[
          sampleSize,
          {
            ...sampleSize,
            id: "00000000-0000-4000-8000-000000000099",
            label: "Archived Legacy Size",
            active: false,
            priceUsdCents: 9900,
          },
        ]}
        editingKey={sampleSize.id}
        formValues={{
          label: "12 x 16 in",
          widthIn: "12",
          heightIn: "16",
          priceDollars: "66.00",
          compareAtDollars: "",
          sortOrder: "0",
          active: true,
          attributes: [],
        }}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onStartCreate={() => undefined}
        onStartEdit={() => undefined}
        onCancel={() => undefined}
        onFieldChange={() => undefined}
        onAttributeChange={() => undefined}
        onAddAttribute={() => undefined}
        onRemoveAttribute={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
        onReload={() => undefined}
      />,
    );

    expect(markup).toContain("Quote product: no sizes or prices.");
    expect(markup).not.toContain("Add size");
    expect(markup).not.toContain("12 x 16 in");
    expect(markup).not.toContain("Archived Legacy Size");
    expect(markup).not.toContain("$66.00");
    expect(markup).not.toContain("$99.00");
    expect(markup).not.toContain("Restore");
    expect(markup).not.toContain("Archive");
    expect(markup).not.toContain("Edit");
    expect(markup).not.toContain("Price (USD)");
  });

  test("renders size editor form with live discount preview, attributes, and stale-write reload", () => {
    const markup = renderToStaticMarkup(
      <AdminSizesEditorContent
        role="admin"
        purchaseMode="buy"
        compareAtEnabled
        sizes={[sampleSize]}
        editingKey={sampleSize.id}
        formValues={{
          label: "12 x 16 in",
          widthIn: "12",
          heightIn: "16",
          priceDollars: "87.00",
          compareAtDollars: "100.00",
          sortOrder: "0",
          active: true,
          attributes: [{ key: "finish", value: "Matte" }],
        }}
        saving={false}
        errorMessage="This record was updated elsewhere."
        staleWrite
        successMessage={null}
        onStartCreate={() => undefined}
        onStartEdit={() => undefined}
        onCancel={() => undefined}
        onFieldChange={() => undefined}
        onAttributeChange={() => undefined}
        onAddAttribute={() => undefined}
        onRemoveAttribute={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
        onReload={() => undefined}
      />,
    );

    expect(markup).toContain("13% off");
    expect(markup).toContain("Save size");
    expect(markup).toContain("Add attribute");
    expect(markup).toContain("Reload latest");
    expect(markup).toContain("replaces the entire attributes map");
  });

  test("stale-write reload preserves dirty fields, refreshes untouched fields, and PATCH omits untouched remote changes", () => {
    const otherSize: AdminSize = {
      ...sampleSize,
      id: "00000000-0000-4000-8000-000000000055",
      label: "8 x 10 in",
      priceUsdCents: 3500,
    };
    const draftA = sizeToDraft(sampleSize);
    const editedA = {
      ...draftA,
      values: { ...draftA.values, label: "12 x 16 in, matte" },
    };
    const draftB = sizeToDraft(otherSize);
    const editedB = {
      ...draftB,
      values: { ...draftB.values, priceDollars: "39.00" },
    };

    // Server updated sampleSize's price & sortOrder remotely while user only edited label.
    const serverLatestA: AdminSize = {
      ...sampleSize,
      priceUsdCents: 7500,
      sortOrder: 3,
      updatedAt: "2026-06-15T16:00:00.000Z",
    };

    const nextDrafts = applySizeReload(
      { [sampleSize.id]: editedA, [otherSize.id]: editedB },
      [serverLatestA, otherSize],
    );
    const reloadedA = nextDrafts[sampleSize.id];
    const reloadedB = nextDrafts[otherSize.id];
    if (!reloadedA || !reloadedB) throw new Error("Missing reloaded drafts.");

    // Dirty field preserved; untouched fields refreshed from latest server.
    expect(reloadedA.values.label).toBe("12 x 16 in, matte");
    expect(reloadedA.values.priceDollars).toBe("75.00");
    expect(reloadedA.values.sortOrder).toBe("3");
    expect(reloadedA.baseUpdatedAt).toBe("2026-06-15T16:00:00.000Z");

    // Unrelated size draft remains completely intact.
    expect(reloadedB.values.priceDollars).toBe("39.00");

    // PATCH for A contains ONLY label + refreshed expectedUpdatedAt.
    const patchA = buildSizePatchChanges(reloadedA, 12, 16, 7500, 10000, 3, {
      finish: "Matte",
    });
    expect(patchA).toEqual({
      expectedUpdatedAt: "2026-06-15T16:00:00.000Z",
      label: "12 x 16 in, matte",
    });
    expect(patchA).not.toHaveProperty("priceUsdCents");
    expect(patchA).not.toHaveProperty("sortOrder");
    expect(patchA).not.toHaveProperty("attributes");
  });

  test("validates dimensions strictly as plain decimals and never coerces empty to zero", () => {
    expect(validateSizeDimensions("12", "16.25")).toEqual({
      ok: true,
      widthIn: 12,
      heightIn: 16.25,
    });
    for (const [w, h] of [
      ["", "12"],
      ["12", "  "],
      ["1e3", "12"],
      ["12", ".5"],
      ["5.", "12"],
      ["12", "1.005"],
      ["1,000", "12"],
      ["9".repeat(50), "12"],
    ] as const) {
      expect(validateSizeDimensions(w, h).ok).toBe(false);
    }
  });

  test("permits size mutations only for admin on buy products", () => {
    expect(canMutateSizes("admin", "buy")).toBe(true);
    expect(canMutateSizes("staff", "buy")).toBe(false);
    expect(canMutateSizes("admin", "quote")).toBe(false);
    expect(canMutateSizes("staff", "quote")).toBe(false);
  });
});
