import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { AdminSize, AdminTemplate } from "@/server/validators/catalog";

import {
  AdminTemplatesEditorContent,
  applyTemplateReload,
  applyUploadedTemplateImage,
  buildTemplatePatchChanges,
  computeTemplatePreviewOverlay,
  parseThicknessMm,
  templateToDraft,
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

  test("stale-write reload preserves dirty fields, refreshes untouched remote fields, and PATCH omits untouched remote edits", () => {
    const otherTemplate: AdminTemplate = {
      ...sampleTemplate,
      id: "00000000-0000-4000-8000-000000000044",
      variantLabel: "Framed print",
      bleedPx: 15,
    };
    const draftA = templateToDraft(sampleTemplate);
    const editedA = {
      ...draftA,
      values: {
        ...draftA.values,
        variantLabel: "Gallery wrap (local)",
        x: "150",
      },
    };
    const draftB = templateToDraft(otherTemplate);
    const editedB = {
      ...draftB,
      values: { ...draftB.values, material: "wood" },
    };

    // Another admin updated untouched fields on sampleTemplate remotely.
    const serverLatestA: AdminTemplate = {
      ...sampleTemplate,
      sizeId: sampleSize.id,
      bleedPx: 45,
      edgeMode: "mirror",
      thicknessMm: 20,
      material: "cotton",
      sortOrder: 4,
      printArea: { x: 100, y: 180, width: 1000, height: 1400 },
      updatedAt: "2026-06-15T15:00:00.000Z",
    };

    const reloaded = applyTemplateReload(
      { [sampleTemplate.id]: editedA, [otherTemplate.id]: editedB },
      [serverLatestA, otherTemplate],
    );
    const reloadedA = reloaded[sampleTemplate.id];
    const reloadedB = reloaded[otherTemplate.id];
    if (!reloadedA || !reloadedB) throw new Error("Missing reloaded drafts.");

    // Dirty fields survive reload.
    expect(reloadedA.values.variantLabel).toBe("Gallery wrap (local)");
    expect(reloadedA.values.x).toBe("150");
    // Untouched remote fields refresh from server.
    expect(reloadedA.values.sizeId).toBe(sampleSize.id);
    expect(reloadedA.values.bleedPx).toBe("45");
    expect(reloadedA.values.edgeMode).toBe("mirror");
    expect(reloadedA.values.thicknessMm).toBe("20");
    expect(reloadedA.values.material).toBe("cotton");
    expect(reloadedA.values.sortOrder).toBe("4");
    expect(reloadedA.values.y).toBe("180");
    expect(reloadedA.values.width).toBe("1000");
    expect(reloadedA.values.height).toBe("1400");
    expect(reloadedA.baseUpdatedAt).toBe("2026-06-15T15:00:00.000Z");

    // Unrelated draft stays intact.
    expect(reloadedB.values.material).toBe("wood");

    // Subsequent PATCH contains ONLY dirty fields + refreshed expectedUpdatedAt.
    const patch = buildTemplatePatchChanges(reloadedA, {
      sizeId: sampleSize.id,
      variantLabel: "Gallery wrap (local)",
      templateImageKey: TEMPLATE_KEY,
      printArea: { x: 150, y: 180, width: 1000, height: 1400 },
      bleedPx: 45,
      edgeMode: "mirror",
      thicknessMm: 20,
      material: "cotton",
      sortOrder: 4,
    });
    expect(patch).toEqual({
      expectedUpdatedAt: "2026-06-15T15:00:00.000Z",
      variantLabel: "Gallery wrap (local)",
      printArea: { x: 150, y: 180, width: 1000, height: 1400 },
    });
    expect(patch).not.toHaveProperty("bleedPx");
    expect(patch).not.toHaveProperty("edgeMode");
    expect(patch).not.toHaveProperty("thicknessMm");
    expect(patch).not.toHaveProperty("material");
    expect(patch).not.toHaveProperty("sortOrder");
    expect(patch).not.toHaveProperty("sizeId");
    expect(patch).not.toHaveProperty("templateImageKey");
  });

  test("repeated stale-write reloads do not corrupt base snapshot and drop converged fields", () => {
    const initial = templateToDraft(sampleTemplate);
    const localEdit = {
      ...initial,
      values: {
        ...initial.values,
        variantLabel: "Shared Final Label",
        material: "linen",
      },
    };

    // Reload 1: remote edits bleedPx only.
    const server1: AdminTemplate = {
      ...sampleTemplate,
      bleedPx: 40,
      updatedAt: "2026-06-15T15:01:00.000Z",
    };
    const after1 = applyTemplateReload({ [sampleTemplate.id]: localEdit }, [
      server1,
    ])[sampleTemplate.id];
    if (!after1) throw new Error("Missing draft after reload 1.");
    expect(after1.values.variantLabel).toBe("Shared Final Label");
    expect(after1.values.material).toBe("linen");
    expect(after1.values.bleedPx).toBe("40");

    // Reload 2: remote converges on variantLabel and also changes sortOrder.
    const server2: AdminTemplate = {
      ...server1,
      variantLabel: "Shared Final Label",
      sortOrder: 7,
      updatedAt: "2026-06-15T15:02:00.000Z",
    };
    const after2 = applyTemplateReload({ [sampleTemplate.id]: after1 }, [
      server2,
    ])[sampleTemplate.id];
    if (!after2) throw new Error("Missing draft after reload 2.");
    expect(after2.values.variantLabel).toBe("Shared Final Label");
    expect(after2.values.material).toBe("linen");
    expect(after2.values.bleedPx).toBe("40");
    expect(after2.values.sortOrder).toBe("7");
    expect(after2.baseUpdatedAt).toBe("2026-06-15T15:02:00.000Z");

    // PATCH omits converged variantLabel and unrelated remote edits (bleedPx, sortOrder).
    const patch = buildTemplatePatchChanges(after2, {
      sizeId: null,
      variantLabel: "Shared Final Label",
      templateImageKey: TEMPLATE_KEY,
      printArea: server2.printArea,
      bleedPx: 40,
      edgeMode: "wrap",
      thicknessMm: 38,
      material: "linen",
      sortOrder: 7,
    });
    expect(patch).toEqual({
      expectedUpdatedAt: "2026-06-15T15:02:00.000Z",
      material: "linen",
    });

    // Reverting material to the latest server value produces a no-op PATCH.
    const noOp = buildTemplatePatchChanges(
      { ...after2, values: { ...after2.values, material: "canvas" } },
      {
        sizeId: null,
        variantLabel: "Shared Final Label",
        templateImageKey: TEMPLATE_KEY,
        printArea: server2.printArea,
        bleedPx: 40,
        edgeMode: "wrap",
        thicknessMm: 38,
        material: "canvas",
        sortOrder: 7,
      },
    );
    expect(noOp).toEqual({ expectedUpdatedAt: "2026-06-15T15:02:00.000Z" });
  });

  test("stale-write reload preserves replacement template image and its reset print-area bounds", () => {
    const initial = templateToDraft(sampleTemplate);
    const nextKey = `templates/${PRODUCT_ID}/00000000-0000-4000-8000-000000000099.png`;
    const withReplacement = {
      ...initial,
      values: applyUploadedTemplateImage(initial.values, {
        key: nextKey,
        url: "https://storage.invalid/new-template.png",
        width: 1200,
        height: 800,
        downscaled: false,
      }),
    };

    const serverLatest: AdminTemplate = {
      ...sampleTemplate,
      printArea: { x: 50, y: 50, width: 1000, height: 1000 },
      material: "acrylic",
      updatedAt: "2026-06-15T15:05:00.000Z",
    };

    const reloaded = applyTemplateReload(
      { [sampleTemplate.id]: withReplacement },
      [serverLatest],
    )[sampleTemplate.id];
    if (!reloaded) throw new Error("Missing reloaded replacement draft.");

    // New image and its reset bounds survive intact even though server changed printArea.
    expect(reloaded.values.templateImageKey).toBe(nextKey);
    expect(reloaded.values.x).toBe("0");
    expect(reloaded.values.y).toBe("0");
    expect(reloaded.values.width).toBe("1200");
    expect(reloaded.values.height).toBe("800");
    // Unrelated untouched metadata still refreshes from server.
    expect(reloaded.values.material).toBe("acrylic");

    const patch = buildTemplatePatchChanges(reloaded, {
      sizeId: null,
      variantLabel: sampleTemplate.variantLabel,
      templateImageKey: nextKey,
      printArea: { x: 0, y: 0, width: 1200, height: 800 },
      bleedPx: sampleTemplate.bleedPx,
      edgeMode: sampleTemplate.edgeMode,
      thicknessMm: sampleTemplate.thicknessMm,
      material: "acrylic",
      sortOrder: sampleTemplate.sortOrder,
    });
    expect(patch).toEqual({
      expectedUpdatedAt: "2026-06-15T15:05:00.000Z",
      templateImageKey: nextKey,
      printArea: { x: 0, y: 0, width: 1200, height: 800 },
    });
    expect(patch).not.toHaveProperty("material");
  });

  test("computes template preview overlay accurately at x=0, full-size edge, and overflow edge", () => {
    const preview = {
      key: TEMPLATE_KEY,
      url: "https://storage.invalid/t.png",
      width: 2000,
      height: 1000,
      downscaled: false,
    };
    const base = {
      sizeId: "",
      variantLabel: "Gallery wrap",
      templateImageKey: TEMPLATE_KEY,
      x: "0",
      y: "100",
      width: "1000",
      height: "500",
      bleedPx: "0",
      edgeMode: "wrap" as const,
      thicknessMm: "",
      material: "",
      sortOrder: "0",
    };

    // x = 0 edge.
    expect(computeTemplatePreviewOverlay(preview, base)).toEqual({
      leftPct: 0,
      topPct: 10,
      widthPct: 50,
      heightPct: 50,
      exceeds: false,
    });

    // Full-size edge.
    expect(
      computeTemplatePreviewOverlay(preview, {
        ...base,
        x: "0",
        y: "0",
        width: "2000",
        height: "1000",
      }),
    ).toEqual({
      leftPct: 0,
      topPct: 0,
      widthPct: 100,
      heightPct: 100,
      exceeds: false,
    });

    // Overflow edge (x + width > preview.width).
    expect(
      computeTemplatePreviewOverlay(preview, {
        ...base,
        x: "1500",
        y: "0",
        width: "600",
        height: "1000",
      }),
    ).toMatchObject({
      leftPct: 75,
      widthPct: 30,
      exceeds: true,
    });
  });
});
