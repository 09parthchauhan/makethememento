import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { AdminGalleryManagerContent } from "./admin-gallery-manager";

const images = [
  {
    key: "products/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000011.webp",
    url: "https://storage.invalid/storage/v1/object/public/product-images/products/1.webp",
  },
  {
    key: "products/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000012.webp",
    url: "https://storage.invalid/storage/v1/object/public/product-images/products/2.webp",
  },
];

describe("AdminGalleryManagerContent", () => {
  test("renders read-only images without upload or mutation controls for staff", () => {
    const markup = renderToStaticMarkup(
      <AdminGalleryManagerContent
        role="staff"
        productName="Classic Canvas"
        images={images}
        selectedFileName={null}
        busy={false}
        uploading={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onSelectFile={() => undefined}
        onUpload={() => undefined}
        onMove={() => undefined}
        onRemove={() => undefined}
        onReload={() => undefined}
      />,
    );

    expect(markup).toContain("Gallery images (2 / 10)");
    expect(markup).toContain("/_next/image");
    expect(markup).not.toContain("Upload image");
    expect(markup).not.toContain("Move left");
    expect(markup).not.toContain("Remove");
  });

  test("renders upload, reorder, remove controls and stale-write reload for admin", () => {
    const markup = renderToStaticMarkup(
      <AdminGalleryManagerContent
        role="admin"
        productName="Classic Canvas"
        images={images}
        selectedFileName="photo.png"
        busy={false}
        uploading={false}
        errorMessage="This record was updated elsewhere."
        staleWrite
        successMessage={null}
        onSelectFile={() => undefined}
        onUpload={() => undefined}
        onMove={() => undefined}
        onRemove={() => undefined}
        onReload={() => undefined}
      />,
    );

    expect(markup).toContain("Upload image");
    expect(markup).toContain("photo.png");
    expect(markup).toContain("Move left");
    expect(markup).toContain("Move right");
    expect(markup).toContain("Remove");
    expect(markup).toContain("Reload latest");
    expect(markup).toContain("1200 px");
  });

  test("shows uploading state and enforces 10-image cap", () => {
    const uploadingMarkup = renderToStaticMarkup(
      <AdminGalleryManagerContent
        role="admin"
        productName="Classic Canvas"
        images={[]}
        selectedFileName="photo.png"
        busy
        uploading
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onSelectFile={() => undefined}
        onUpload={() => undefined}
        onMove={() => undefined}
        onRemove={() => undefined}
        onReload={() => undefined}
      />,
    );
    expect(uploadingMarkup).toContain('aria-busy="true"');
    expect(uploadingMarkup).toContain("Uploading");

    const fullImages = Array.from({ length: 10 }, (_, i) => ({
      key: `products/00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}.webp`,
      url: `https://storage.invalid/storage/v1/object/public/product-images/products/${i}.webp`,
    }));
    const fullMarkup = renderToStaticMarkup(
      <AdminGalleryManagerContent
        role="admin"
        productName="Classic Canvas"
        images={fullImages}
        selectedFileName={null}
        busy={false}
        uploading={false}
        errorMessage={null}
        staleWrite={false}
        successMessage={null}
        onSelectFile={() => undefined}
        onUpload={() => undefined}
        onMove={() => undefined}
        onRemove={() => undefined}
        onReload={() => undefined}
      />,
    );
    expect(fullMarkup).toContain("Gallery images (10 / 10)");
    expect(fullMarkup).toContain("Maximum of 10 gallery images reached");
  });
});
