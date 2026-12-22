import "server-only";

import { createClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";
import { assertBackendServicesAvailable } from "@/lib/mock-mode";

import { PRODUCT_IMAGES_BUCKET } from "./buckets";
import { StorageError } from "./errors";

export type ProductImageContentType = "image/webp" | "image/png";

/** Server-side writes to the product-images bucket. Keys come from productImageKey. */
export interface ProductImageStore {
  put(
    key: string,
    bytes: Uint8Array,
    contentType: ProductImageContentType,
  ): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Narrow structural boundary, satisfied by Supabase and offline test clients. */
export interface ProductImageStorageClient {
  storage: {
    from(bucket: string): {
      upload(
        key: string,
        body: Uint8Array,
        options: { contentType: string; upsert: false; cacheControl: string },
      ): PromiseLike<{ error: unknown }>;
      remove(keys: string[]): PromiseLike<{ error: unknown }>;
    };
  };
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY_TYPES: Array<[RegExp, ProductImageContentType]> = [
  [new RegExp(`^products/${UUID}/${UUID}\\.webp$`), "image/webp"],
  [new RegExp(`^templates/${UUID}/${UUID}\\.png$`), "image/png"],
];
// Objects are never overwritten (upsert false), so a long cache is safe.
const CACHE_SECONDS = "31536000";

function keyType(key: string): ProductImageContentType | undefined {
  return KEY_TYPES.find(([pattern]) => pattern.test(key))?.[1];
}

export function createProductImageStore(
  injectedClient?: ProductImageStorageClient,
): ProductImageStore {
  let client = injectedClient;
  function bucket() {
    assertBackendServicesAvailable(process.env);
    client ??= createClient(env.STORAGE_URL, env.STORAGE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    }) as unknown as ProductImageStorageClient;
    return client.storage.from(PRODUCT_IMAGES_BUCKET);
  }

  async function run(operation: () => PromiseLike<{ error: unknown }>) {
    let failed: boolean;
    try {
      failed = Boolean((await operation()).error);
    } catch {
      failed = true;
    }
    if (failed) throw new StorageError("provider_failure");
  }

  return {
    async put(key, bytes, contentType) {
      if (keyType(key) !== contentType) throw new StorageError("invalid_input");
      await run(() =>
        bucket().upload(key, bytes, {
          contentType,
          upsert: false,
          cacheControl: CACHE_SECONDS,
        }),
      );
    },
    async remove(key) {
      if (!keyType(key)) throw new StorageError("invalid_input");
      await run(() => bucket().remove([key]));
    },
  };
}
