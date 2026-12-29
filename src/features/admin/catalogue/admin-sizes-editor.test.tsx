import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { AdminSize } from "@/server/validators/catalog";

import { AdminSizesEditorContent } from "./admin-sizes-editor";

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
});
