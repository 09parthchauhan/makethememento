import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { STORAGE_URL: "https://storage.invalid", STORAGE_KEY: "fake" },
}));
const supabase = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => supabase);

const { createProductImageStore } = await import("./product-image-store");

const productId = "11111111-1111-4111-8111-111111111111";
const objectId = "22222222-2222-4222-8222-222222222222";
const galleryKey = `products/${productId}/${objectId}.webp`;
const templateKey = `templates/${productId}/${objectId}.png`;

function fakeClient(result: { error: unknown } = { error: null }) {
  const upload = vi.fn(async () => result);
  const remove = vi.fn(async () => result);
  const from = vi.fn<
    (bucket: string) => { upload: typeof upload; remove: typeof remove }
  >(() => ({ upload, remove }));
  return { client: { storage: { from } }, upload, remove, from };
}

describe("product image store", () => {
  test("creating the store contacts nothing", () => {
    createProductImageStore();
    expect(supabase.createClient).not.toHaveBeenCalled();
  });

  test("put uploads to product-images with upsert off and the right type", async () => {
    const fake = fakeClient();
    const store = createProductImageStore(fake.client);
    const bytes = new Uint8Array([1, 2, 3]);
    await store.put(galleryKey, bytes, "image/webp");
    await store.put(templateKey, bytes, "image/png");
    expect(fake.from).toHaveBeenCalledWith("product-images");
    expect(fake.from.mock.calls.every(([b]) => b === "product-images")).toBe(
      true,
    );
    expect(fake.upload).toHaveBeenNthCalledWith(1, galleryKey, bytes, {
      contentType: "image/webp",
      upsert: false,
      cacheControl: "31536000",
    });
    expect(fake.upload).toHaveBeenNthCalledWith(2, templateKey, bytes, {
      contentType: "image/png",
      upsert: false,
      cacheControl: "31536000",
    });
  });

  test.each([
    ["a design key", `designs/${productId}/original`, "image/webp"],
    ["traversal", `products/${productId}/../x.webp`, "image/webp"],
    ["a gallery key typed as PNG", galleryKey, "image/png"],
    ["a template key typed as WebP", templateKey, "image/webp"],
    ["a png gallery key", `products/${productId}/${objectId}.png`, "image/png"],
    ["an uppercase id", galleryKey.toUpperCase(), "image/webp"],
  ])("put refuses %s before contacting storage", async (_l, key, type) => {
    const fake = fakeClient();
    const store = createProductImageStore(fake.client);
    await expect(
      store.put(key, new Uint8Array([1]), type as "image/webp"),
    ).rejects.toMatchObject({ name: "StorageError", code: "invalid_input" });
    expect(fake.upload).not.toHaveBeenCalled();
  });

  test("provider errors become a fixed provider_failure without the cause", async () => {
    const leaked = "secret-provider-detail";
    const fake = fakeClient({ error: new Error(leaked) });
    const store = createProductImageStore(fake.client);
    const failure = await store
      .put(galleryKey, new Uint8Array([1]), "image/webp")
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "provider_failure" });
    expect(String((failure as Error).message)).not.toContain(leaked);
    expect((failure as Error).cause).toBeUndefined();
    fake.upload.mockRejectedValueOnce(new Error(leaked));
    await expect(
      store.put(galleryKey, new Uint8Array([1]), "image/webp"),
    ).rejects.toMatchObject({ code: "provider_failure" });
  });

  test("remove deletes exactly one validated key", async () => {
    const fake = fakeClient();
    const store = createProductImageStore(fake.client);
    await store.remove(galleryKey);
    expect(fake.remove).toHaveBeenCalledExactlyOnceWith([galleryKey]);
    await expect(store.remove("products/")).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(fake.remove).toHaveBeenCalledTimes(1);
    fake.remove.mockResolvedValueOnce({ error: new Error("x") });
    await expect(store.remove(galleryKey)).rejects.toMatchObject({
      code: "provider_failure",
    });
  });
});
