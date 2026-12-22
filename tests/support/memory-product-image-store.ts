import { vi } from "vitest";

type StoredObject = { bytes: Uint8Array; contentType: string };

/**
 * In-memory stand-in for the product-image storage adapter. Tests never
 * contact real storage. Like the real adapter (upsert false), a second put
 * to the same key fails.
 */
export function createMemoryProductImageStore() {
  const objects = new Map<string, StoredObject>();
  return {
    objects,
    put: vi.fn(async (key: string, bytes: Uint8Array, contentType: string) => {
      if (objects.has(key)) throw new Error("object exists");
      objects.set(key, { bytes: Uint8Array.from(bytes), contentType });
    }),
    remove: vi.fn(async (key: string) => {
      objects.delete(key);
    }),
  };
}
