"use client";

import { useCallback, useRef, useState } from "react";
import Image from "next/image";

import {
  adminProductPatchSchema,
  type AdminProductDetail,
} from "@/server/validators/catalog";

import {
  AdminBadge,
  AdminErrorBanner,
  AdminSuccessBanner,
} from "../admin-feedback";
import { updateAdminProduct, uploadGalleryImage } from "./admin-api-client";
import {
  mapImageUploadError,
  MAX_GALLERY_IMAGES,
  readImageDimensions,
  reorderItems,
  validateGalleryImageDimensions,
  validateImageFileHint,
} from "./admin-pricing";

export type GalleryImageItem = AdminProductDetail["images"][number];

export function AdminGalleryManager({
  role,
  product,
  disabled,
  onProductUpdated,
  onBusyChange,
  onReload,
}: {
  role: "admin" | "staff";
  product: AdminProductDetail;
  disabled: boolean;
  onProductUpdated: (updated: AdminProductDetail) => void;
  onBusyChange?: (busy: boolean) => void;
  onReload: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectSeqRef = useRef(0);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [staleWrite, setStaleWrite] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const busy = uploading || mutating || disabled;

  const handleSelectFile = useCallback((file: File | null) => {
    const seq = selectSeqRef.current + 1;
    selectSeqRef.current = seq;
    setErrorMessage(null);
    setStaleWrite(false);
    setSuccessMessage(null);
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
    void readImageDimensions(file).then((dims) => {
      if (selectSeqRef.current !== seq || !dims) return;
      const dimError = validateGalleryImageDimensions(dims.width, dims.height);
      if (dimError) {
        setSelectedFile(null);
        setErrorMessage(dimError);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    });
  }, []);

  const handleUpload = useCallback(async () => {
    if (
      role !== "admin" ||
      busy ||
      !selectedFile ||
      product.images.length >= MAX_GALLERY_IMAGES
    ) {
      return;
    }

    setUploading(true);
    onBusyChange?.(true);
    setErrorMessage(null);
    setStaleWrite(false);
    setSuccessMessage(null);

    let res;
    try {
      res = await uploadGalleryImage(product.id, selectedFile);
    } finally {
      setUploading(false);
      onBusyChange?.(false);
    }

    if (!res.ok) {
      if (res.aborted) return;
      setErrorMessage(mapImageUploadError(res.error));
      setStaleWrite(res.error.code === "stale_write");
      return;
    }

    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    onProductUpdated(res.data);
    setSuccessMessage("Gallery image uploaded and product timestamp updated.");
  }, [
    role,
    busy,
    selectedFile,
    product.id,
    product.images.length,
    onProductUpdated,
    onBusyChange,
  ]);

  const patchImageKeys = useCallback(
    async (nextKeys: string[], successText: string) => {
      if (role !== "admin" || busy) return;
      const parsed = adminProductPatchSchema.safeParse({
        imageKeys: nextKeys,
        expectedUpdatedAt: product.updatedAt,
      });
      if (!parsed.success) {
        setErrorMessage("Could not prepare image list update.");
        return;
      }

      setMutating(true);
      onBusyChange?.(true);
      setErrorMessage(null);
      setStaleWrite(false);
      setSuccessMessage(null);

      let res;
      try {
        res = await updateAdminProduct(product.id, parsed.data);
      } finally {
        setMutating(false);
        onBusyChange?.(false);
      }

      if (!res.ok) {
        if (res.aborted) return;
        setErrorMessage(res.error.message);
        setStaleWrite(res.error.code === "stale_write");
        return;
      }

      onProductUpdated(res.data);
      setSuccessMessage(successText);
    },
    [role, busy, product.id, product.updatedAt, onProductUpdated, onBusyChange],
  );

  const handleMove = useCallback(
    (fromIndex: number, direction: -1 | 1) => {
      const toIndex = fromIndex + direction;
      const nextKeys = reorderItems(product.imageKeys, fromIndex, toIndex);
      if (nextKeys.join("|") === product.imageKeys.join("|")) return;
      void patchImageKeys(nextKeys, "Gallery image order updated.");
    },
    [product.imageKeys, patchImageKeys],
  );

  const handleRemove = useCallback(
    (key: string) => {
      const nextKeys = product.imageKeys.filter((item) => item !== key);
      void patchImageKeys(nextKeys, "Gallery image removed from this product.");
    },
    [product.imageKeys, patchImageKeys],
  );

  return (
    <AdminGalleryManagerContent
      role={role}
      productName={product.name}
      images={product.images}
      selectedFileName={selectedFile?.name ?? null}
      busy={busy}
      uploading={uploading}
      errorMessage={errorMessage}
      staleWrite={staleWrite}
      successMessage={successMessage}
      fileInputRef={fileInputRef}
      onSelectFile={handleSelectFile}
      onUpload={handleUpload}
      onMove={handleMove}
      onRemove={handleRemove}
      onReload={onReload}
    />
  );
}

export function AdminGalleryManagerContent({
  role,
  productName,
  images,
  selectedFileName,
  busy,
  uploading,
  errorMessage,
  staleWrite,
  successMessage,
  fileInputRef,
  onSelectFile,
  onUpload,
  onMove,
  onRemove,
  onReload,
}: {
  role: "admin" | "staff";
  productName: string;
  images: readonly GalleryImageItem[];
  selectedFileName: string | null;
  busy: boolean;
  uploading: boolean;
  errorMessage: string | null;
  staleWrite: boolean;
  successMessage: string | null;
  fileInputRef?: React.RefObject<HTMLInputElement | null>;
  onSelectFile: (file: File | null) => void;
  onUpload: () => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (key: string) => void;
  onReload: () => void;
}) {
  const atLimit = images.length >= MAX_GALLERY_IMAGES;

  return (
    <section
      aria-labelledby="gallery-heading"
      aria-busy={uploading || undefined}
      className="space-y-4 rounded-panel border border-brand-camel/40 bg-brand-white p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="gallery-heading"
          className="font-display text-2xl text-brand-chocolate"
        >
          Gallery images ({images.length} / {MAX_GALLERY_IMAGES})
        </h2>
        {role === "staff" ? (
          <AdminBadge tone="neutral">Read-only</AdminBadge>
        ) : null}
      </div>

      {successMessage ? <AdminSuccessBanner message={successMessage} /> : null}
      {errorMessage ? (
        <AdminErrorBanner
          message={errorMessage}
          onRetry={staleWrite ? onReload : undefined}
          retryLabel={staleWrite ? "Reload latest" : "Try again"}
        />
      ) : null}

      {role === "admin" ? (
        <div className="space-y-3 rounded-soft border border-brand-camel/35 bg-brand-papaya/20 p-4">
          <p className="text-xs leading-5 text-brand-chocolate/75">
            JPEG, PNG, or WebP · Max 8 MB · Shortest side at least 1200 px. The
            server checks real file bytes, re-encodes to WebP (max 2400 px),
            strips metadata, and updates the product&apos;s{" "}
            <code>updatedAt</code>.
          </p>
          {atLimit ? (
            <p className="text-xs font-semibold text-brand-chocolate">
              Maximum of {MAX_GALLERY_IMAGES} gallery images reached. Remove an
              image before uploading another.
            </p>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <label className="min-w-0 flex-1 text-xs font-semibold uppercase tracking-wide text-brand-chocolate/70">
                <span className="sr-only">Choose gallery image file</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={busy || atLimit}
                  onChange={(event) => {
                    onSelectFile(event.currentTarget.files?.[0] ?? null);
                  }}
                  className="block w-full text-sm font-normal normal-case tracking-normal text-brand-chocolate file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-soft file:border file:border-brand-chocolate file:bg-brand-white file:px-3 file:text-xs file:font-semibold file:text-brand-chocolate disabled:opacity-60"
                />
              </label>
              <button
                type="button"
                disabled={busy || !selectedFileName || atLimit}
                onClick={onUpload}
                className="min-h-11 shrink-0 rounded-soft bg-brand-chocolate px-5 text-sm font-semibold text-brand-white hover:bg-[#74421f] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {uploading ? "Uploading…" : "Upload image"}
              </button>
            </div>
          )}
          {selectedFileName && !uploading ? (
            <p className="text-xs text-brand-chocolate/70">
              Ready to upload: <strong>{selectedFileName}</strong>
            </p>
          ) : null}
          {uploading ? (
            <p
              role="status"
              aria-live="polite"
              className="text-xs font-medium text-brand-chocolate"
            >
              Uploading and optimizing image… Please do not close this page.
            </p>
          ) : null}
        </div>
      ) : null}

      {images.length === 0 ? (
        <p className="text-sm text-brand-chocolate/70">
          No gallery images uploaded yet.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {images.map((image, index) => (
            <li
              key={image.key}
              className="overflow-hidden rounded-soft border border-brand-camel/40 bg-brand-white"
            >
              <div className="relative aspect-square bg-brand-papaya/25">
                <Image
                  src={image.url}
                  alt={`${productName} gallery image ${index + 1}`}
                  fill
                  sizes="(max-width: 640px) 92vw, (max-width: 1024px) 44vw, 22vw"
                  className="object-cover"
                />
                <span className="absolute left-2 top-2 rounded-soft bg-brand-white/95 px-2 py-0.5 text-xs font-semibold text-brand-chocolate">
                  #{index + 1}
                </span>
              </div>
              {role === "admin" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-brand-camel/25 p-2.5">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={busy || index === 0}
                      onClick={() => onMove(index, -1)}
                      aria-label={`Move image ${index + 1} left`}
                      className="min-h-9 rounded-soft border border-brand-camel/70 px-2.5 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Move left
                    </button>
                    <button
                      type="button"
                      disabled={busy || index === images.length - 1}
                      onClick={() => onMove(index, 1)}
                      aria-label={`Move image ${index + 1} right`}
                      className="min-h-9 rounded-soft border border-brand-camel/70 px-2.5 text-xs font-semibold text-brand-chocolate hover:bg-brand-papaya/50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Move right
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onRemove(image.key)}
                    aria-label={`Remove image ${index + 1}`}
                    className="min-h-9 rounded-soft border border-red-900/35 px-2.5 text-xs font-semibold text-red-900 hover:bg-red-50 disabled:opacity-40"
                  >
                    Remove
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
