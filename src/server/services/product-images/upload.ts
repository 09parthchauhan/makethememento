import "server-only";

import { eq } from "drizzle-orm";

import { ForbiddenError } from "@/server/auth/errors";
import type { StaffOrAdminAuth } from "@/server/auth/guards";
import { withDbActor, type DbTransaction } from "@/server/db/client";
import { products } from "@/server/db/schema";
import { loadAdminProductDetail } from "@/server/services/admin-catalog/products";
import { bumpUpdatedAt } from "@/server/services/admin-catalog/shared";
import { writeAudit } from "@/server/services/audit";
import {
  PRODUCT_IMAGES_BUCKET,
  productImageKey,
} from "@/server/storage/buckets";
import {
  createProductImageStore,
  type ProductImageStore,
} from "@/server/storage/product-image-store";
import { createStorageService } from "@/server/storage/service";
import type {
  AdminProductDetail,
  ImageUploadPurpose,
} from "@/server/validators/catalog";

import { AdminCatalogError } from "../admin-catalog-errors";
import { processProductImage } from "./pipeline";

type Auth = Pick<StaffOrAdminAuth, "role" | "adminUserId" | "actor">;

export type ImageUploadInput = {
  purpose: ImageUploadPurpose;
  bytes: Uint8Array;
};

export type ImageUploadResult =
  | { purpose: "gallery"; product: AdminProductDetail }
  | {
      purpose: "template";
      key: string;
      url: string;
      width: number;
      height: number;
      downscaled: boolean;
    };

export const MAX_GALLERY_IMAGES = 10;

let defaultStore: ProductImageStore | undefined;

type ProductState = {
  purchaseMode: "buy" | "quote";
  imageKeys: string[];
};

async function readProduct(
  tx: DbTransaction,
  productId: string,
  lock: boolean,
): Promise<ProductState | undefined> {
  const query = tx
    .select({
      purchaseMode: products.purchaseMode,
      imageKeys: products.imageKeys,
    })
    .from(products)
    .where(eq(products.id, productId));
  const [row] = lock ? await query.for("update") : await query;
  return row;
}

function assertUploadAllowed(
  product: ProductState | undefined,
  purpose: ImageUploadPurpose,
): asserts product is ProductState {
  if (!product) throw new AdminCatalogError("not_found");
  if (purpose === "template" && product.purchaseMode === "quote") {
    throw new AdminCatalogError("rule_violation");
  }
  if (purpose === "gallery" && product.imageKeys.length >= MAX_GALLERY_IMAGES) {
    throw new AdminCatalogError("rule_violation");
  }
}

function logEvent(entry: Record<string, string>): void {
  console.error(JSON.stringify(entry));
}

/**
 * Admin image upload. Order: validate and re-encode, upload to storage, then
 * one transaction that re-checks the product, attaches a gallery key and
 * writes the audit row. If that transaction fails the object is deleted
 * (best effort). Logs carry the key and error class only.
 */
export async function uploadProductImage(
  auth: Auth,
  productId: string,
  input: ImageUploadInput,
  deps: { store?: ProductImageStore } = {},
): Promise<ImageUploadResult> {
  if (auth.role !== "admin") throw new ForbiddenError();
  const { purpose } = input;

  // Cheap refusals first, so a doomed upload never reaches storage.
  assertUploadAllowed(
    await withDbActor(auth.actor, (tx) => readProduct(tx, productId, false)),
    purpose,
  );
  const image = await processProductImage(input.bytes, purpose);
  const key = productImageKey(productId, purpose);
  const store = deps.store ?? (defaultStore ??= createProductImageStore());
  await store.put(key, image.bytes, image.contentType);

  const upload = { key, bytes: image.byteLength, sha256: image.sha256 };
  try {
    return await withDbActor(
      auth.actor,
      async (tx): Promise<ImageUploadResult> => {
        const product = await readProduct(tx, productId, true);
        assertUploadAllowed(product, purpose);
        if (purpose === "template") {
          await writeAudit(tx, auth, {
            action: "product.template_image_upload",
            entity: "product",
            entityId: productId,
            changes: { upload },
          });
          const url = createStorageService().productImageUrl(
            PRODUCT_IMAGES_BUCKET,
            key,
          );
          return {
            purpose,
            key,
            url,
            width: image.width,
            height: image.height,
            downscaled: image.downscaled,
          };
        }
        const imageKeys = [...product.imageKeys, key];
        await tx
          .update(products)
          .set({ imageKeys, updatedAt: bumpUpdatedAt(products.updatedAt) })
          .where(eq(products.id, productId));
        await writeAudit(tx, auth, {
          action: "product.images_update",
          entity: "product",
          entityId: productId,
          changes: {
            imageKeys: { from: product.imageKeys, to: imageKeys },
            upload,
          },
        });
        return {
          purpose,
          product: await loadAdminProductDetail(tx, productId),
        };
      },
    );
  } catch (error) {
    logEvent({
      event: "image_upload_db_failed",
      key,
      errorType: error instanceof Error ? error.name : "unknown",
    });
    try {
      await store.remove(key);
    } catch {
      logEvent({ event: "product_image_orphan", key });
    }
    throw error;
  }
}
