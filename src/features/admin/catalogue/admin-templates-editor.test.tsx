import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { AdminSize, AdminTemplate } from "@/server/validators/catalog";

import {
  AdminTemplatesEditorContent,
  applyUploadedTemplateImage,
  parseThicknessMm,
  validateTemplateNumericFields,
} from "./admin-templates-editor";

const TS = "2026-06-15T14:30:00.000Z";
const PRODUCT_ID = "00000000-0000-4000-8000-000000000002";
const TEMPLATE_KEY = `templates/${PRODUCT_ID}/00000000-0000-4000-8000-000000000005.png`;

const sampleSize: AdminSize = {
  id: "00000000-0000-4000-8000-000000000003",
  label: "12 x 16 in",
  widthIn: 12,
  heightIn: 16,
  priceUsdCents: 4900,
  compareAtPriceUsdCents: null,
  currency: "USD",
  attributes: {},
  sortOrder: 0,
  active: true,
  createdAt: TS,
  updatedAt: TS,
};

const sampleTemplate: AdminTemplate = {
  id: "00000000-0000-4000-8000-000000000004",
  sizeId: null,
  variantLabel: "Gallery wrap",
  templateImageKey: TEMPLATE_KEY,
  templateImageUrl:
    "https://storage.invalid/storage/v1/object/public/product-images/templates/demo.png",
  printArea: { x: 100, y: 120, width: 1200, height: 1600 },
  bleedPx: 30,
  edgeMode: "wrap",
  thicknessMm: 38,
  material: "canvas",
  sortOrder: 0,
  active: true,
  createdAt: TS,
  updatedAt: TS,
};

describe("AdminTemplatesEditorContent", () => {
  test("renders read-only template list for staff without upload or edit controls", () => {
    const markup = renderToStaticMarkup(
      <AdminTemplatesEditorContent
        role="staff"
        purchaseMode="buy"
        sizes={[sampleSize]}
        templates={[sampleTemplate]}
        editingKey={null}
        formValues={null}
        uploadedPreview={null}
        selectedFileName={null}
        uploading={false}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onSelectFile={() => undefined}
        onUpload={() => undefined}
        onStartCreate={() => undefined}
        onStartEdit={() => undefined}
        onCancel={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
        onReload={() => undefined}
      />,
    );

    expect(markup).toContain("Gallery wrap");
    expect(markup).toContain("All sizes");
    expect(markup).toContain("wrap");
    expect(markup).toContain("30 px");
    expect(markup).not.toContain("Upload template PNG");
    expect(markup).not.toContain("Add template");
  });

  test("labels inactive templates and sizes as Inactive rather than Archived", () => {
    const markup = renderToStaticMarkup(
      <AdminTemplatesEditorContent
        role="staff"
        purchaseMode="buy"
        sizes={[{ ...sampleSize, active: false }]}
        templates={[{ ...sampleTemplate, active: false }]}
        editingKey="new"
        formValues={{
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
        }}
        uploadedPreview={null}
        selectedFileName={null}
        uploading={false}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onSelectFile={() => undefined}
        onUpload={() => undefined}
        onStartCreate={() => undefined}
        onStartEdit={() => undefined}
        onCancel={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
        onReload={() => undefined}
      />,
    );

    expect(markup).toContain(">Inactive<");
    expect(markup).not.toContain(">Archived<");
  });

  test("shows quote-product notice when purchaseMode is quote", () => {
    const markup = renderToStaticMarkup(
      <AdminTemplatesEditorContent
        role="admin"
        purchaseMode="quote"
        sizes={[]}
        templates={[]}
        editingKey={null}
        formValues={null}
        uploadedPreview={null}
        selectedFileName={null}
        uploading={false}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onSelectFile={() => undefined}
        onUpload={() => undefined}
        onStartCreate={() => undefined}
        onStartEdit={() => undefined}
        onCancel={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
        onReload={() => undefined}
      />,
    );

    expect(markup).toContain("Templates are only available for buy products");
    expect(markup).not.toContain("Add template");
  });

  test("displays downscaled warning, stored dimensions, and print-area overlay preview", () => {
    const markup = renderToStaticMarkup(
      <AdminTemplatesEditorContent
        role="admin"
        purchaseMode="buy"
        sizes={[sampleSize]}
        templates={[sampleTemplate]}
        editingKey="new"
        formValues={{
          sizeId: "",
          variantLabel: "Gallery wrap",
          templateImageKey: TEMPLATE_KEY,
          x: "240",
          y: "160",
          width: "1200",
          height: "800",
          bleedPx: "24",
          edgeMode: "wrap",
          thicknessMm: "38",
          material: "canvas",
          sortOrder: "0",
        }}
        uploadedPreview={{
          key: TEMPLATE_KEY,
          url: "https://storage.invalid/storage/v1/object/public/product-images/templates/demo.png",
          width: 2400,
          height: 1600,
          downscaled: true,
        }}
        selectedFileName="large-template.png"
        uploading={false}
        saving={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onSelectFile={() => undefined}
        onUpload={() => undefined}
        onStartCreate={() => undefined}
        onStartEdit={() => undefined}
        onCancel={() => undefined}
        onFieldChange={() => undefined}
        onSubmit={() => undefined}
        onToggleArchive={() => undefined}
        onReload={() => undefined}
        onResetDimensions={() => undefined}
      />,
    );

    expect(markup).toContain("downscaled");
    expect(markup).toContain("2400 × 1600 px");
    expect(markup).toContain("Measure print area against the stored image");
    expect(markup).toContain('aria-label="Print area preview"');
    expect(markup).toContain("left:10%");
    expect(markup).toContain("top:10%");
    expect(markup).toContain("width:50%");
    expect(markup).toContain("height:50%");
    expect(markup).toContain("Reset to stored dimensions");
    expect(markup).toContain("Save template");
  });

  test("replaces stale form dimensions when uploading a replacement template image", () => {
    const previousForm = {
      sizeId: "",
      variantLabel: "Gallery wrap",
      templateImageKey: TEMPLATE_KEY,
      x: "100",
      y: "200",
      width: "2000",
      height: "2000",
      bleedPx: "30",
      edgeMode: "wrap" as const,
      thicknessMm: "38",
      material: "canvas",
      sortOrder: "0",
    };
    const nextKey = `templates/${PRODUCT_ID}/00000000-0000-4000-8000-000000000099.png`;
    const updated = applyUploadedTemplateImage(previousForm, {
      key: nextKey,
      url: "https://storage.invalid/new-template.png",
      width: 1200,
      height: 800,
      downscaled: true,
    });

    expect(updated.templateImageKey).toBe(nextKey);
    expect(updated.x).toBe("0");
    expect(updated.y).toBe("0");
    expect(updated.width).toBe("1200");
    expect(updated.height).toBe("800");
    expect(updated.variantLabel).toBe("Gallery wrap");
  });

  test("validates empty numeric inputs, bounds against stored image, and thickness precision", () => {
    const base = {
      sizeId: "",
      variantLabel: "Gallery wrap",
      templateImageKey: TEMPLATE_KEY,
      x: "0",
      y: "0",
      width: "1200",
      height: "800",
      bleedPx: "20",
      edgeMode: "wrap" as const,
      thicknessMm: "12.50",
      material: "canvas",
      sortOrder: "0",
    };
    const preview = {
      key: TEMPLATE_KEY,
      url: "https://storage.invalid/t.png",
      width: 1200,
      height: 800,
      downscaled: false,
    };

    expect(validateTemplateNumericFields(base, preview)).toEqual({
      ok: true,
      data: {
        printArea: { x: 0, y: 0, width: 1200, height: 800 },
        bleedPx: 20,
        sortOrder: 0,
        thicknessMm: 12.5,
      },
    });

    // Empty fields must not silently coerce to 0.
    expect(
      validateTemplateNumericFields({ ...base, x: "" }, preview),
    ).toMatchObject({ ok: false, message: "Print area X is required." });
    expect(
      validateTemplateNumericFields({ ...base, bleedPx: "  " }, preview),
    ).toMatchObject({ ok: false, message: "Bleed is required." });
    expect(
      validateTemplateNumericFields({ ...base, sortOrder: "" }, preview),
    ).toMatchObject({ ok: false, message: "Sort order is required." });

    // Out-of-bounds relative to uploaded stored image.
    const tooTall = validateTemplateNumericFields(
      { ...base, height: "900" },
      preview,
    );
    expect(tooTall.ok).toBe(false);
    if (!tooTall.ok) {
      expect(tooTall.message).toContain("1200 × 800 px");
    }

    // Thickness decimal precision and invalid inputs.
    expect(parseThicknessMm("")).toEqual({ ok: true, value: null });
    expect(parseThicknessMm("3.5")).toEqual({ ok: true, value: 3.5 });
    expect(parseThicknessMm("3.14")).toEqual({ ok: true, value: 3.14 });
    const tooPrecise = parseThicknessMm("3.141");
    expect(tooPrecise.ok).toBe(false);
    if (!tooPrecise.ok) {
      expect(tooPrecise.message).toContain("at most 2 decimal places");
    }
    expect(parseThicknessMm("0").ok).toBe(false);
    expect(parseThicknessMm("-1").ok).toBe(false);
    expect(parseThicknessMm("abc").ok).toBe(false);
  });
});
