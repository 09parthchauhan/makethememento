import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { DbActor } from "@/server/db/actor";
import { withDbActor } from "@/server/db/client";

import {
  createStorageService,
  StorageError,
  type StorageClient,
} from "./service";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: {
    STORAGE_URL: "https://storage.invalid",
    STORAGE_KEY: "fake-storage-credential",
  },
}));
vi.mock("@/server/db/client", () => ({ withDbActor: vi.fn() }));
// An accidental default provider construction must fail, not reach a network.
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => {
    throw new Error("Unexpected real storage client");
  }),
}));
const { createClient } = await import("@supabase/supabase-js");

const id = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const customerId = "33333333-3333-4333-8333-333333333333";
const customer: DbActor = { kind: "customer", customerId };
const staff: DbActor = { kind: "staff", adminUserId: customerId };
const guest: DbActor = { kind: "guest", guestSessionHash: "a".repeat(64) };
const signedUrl = "https://storage.invalid/private?token=fake-signature";
const publicUrl = "https://storage.invalid/product-images/catalogue/photo.jpg";
const stored = {
  id,
  originalFileKey: `designs/${id}/original`,
  previewFileKey: `designs/${id}/preview`,
  printFileKey: `designs/${id}/print`,
};
type Files = ReturnType<StorageClient["storage"]["from"]>;
const createSignedUrl = vi.fn<Files["createSignedUrl"]>(async () => ({
  data: { signedUrl },
  error: null as unknown,
}));
const getPublicUrl = vi.fn<Files["getPublicUrl"]>(() => ({
  data: { publicUrl },
}));
const from = vi.fn<StorageClient["storage"]["from"]>(() => ({
  createSignedUrl,
  getPublicUrl,
}));
const client: StorageClient = { storage: { from } };
const service = createStorageService(client);

beforeEach(() => {
  vi.mocked(withDbActor).mockResolvedValue(stored);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("blocks storage calls in development mock mode before database or provider access", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PHASE", "phase-development-server");
  vi.stubEnv("MOCK_MODE", "true");

  expect(() => createStorageService(client)).toThrow(
    "Backend services are unavailable while MOCK_MODE=true in development.",
  );

  await expect(
    service.signedDesignUrl(customer, {
      designId: id,
      kind: "preview",
      expiresIn: 60,
    }),
  ).rejects.toThrow(
    "Backend services are unavailable while MOCK_MODE=true in development.",
  );
  expect(() => service.productImageUrl("product-images", "photo.jpg")).toThrow(
    "Backend services are unavailable while MOCK_MODE=true in development.",
  );
  expect(withDbActor).not.toHaveBeenCalled();
  expect(createClient).not.toHaveBeenCalled();
});

async function safeError(operation: Promise<unknown>, code: string) {
  const error: unknown = await operation.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(StorageError);
  expect(error).toMatchObject({ code });
  const rendered = `${String(error)} ${JSON.stringify(error)}`;
  for (const value of [
    stored.originalFileKey,
    signedUrl,
    "fake-storage-credential",
  ]) {
    expect(rendered).not.toContain(value);
  }
  expect(error).not.toHaveProperty("cause");
}

describe("signed design links", () => {
  test.each([
    ["original", "customer-originals", 300],
    ["preview", "customer-previews", 300],
    ["print", "print-files", 60],
  ] as const)(
    "signs stored %s in its private bucket",
    async (kind, bucket, seconds) => {
      await expect(
        service.signedDesignUrl(staff, {
          designId: id,
          kind,
          expiresIn: seconds,
        }),
      ).resolves.toBe(signedUrl);
      expect(withDbActor).toHaveBeenCalledWith(staff, expect.any(Function));
      expect(from).toHaveBeenCalledExactlyOnceWith(bucket);
      expect(createSignedUrl).toHaveBeenCalledExactlyOnceWith(
        `designs/${id}/${kind}`,
        seconds,
      );
      expect(getPublicUrl).not.toHaveBeenCalled();
    },
  );

  test("waits for the authorized database read before any storage access", async () => {
    let finish: ((row: typeof stored) => void) | undefined;
    vi.mocked(withDbActor).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = service.signedDesignUrl(customer, {
      designId: id,
      kind: "preview",
      expiresIn: 1,
    });
    expect(from).not.toHaveBeenCalled();
    if (!finish) throw new Error("database read did not start");
    finish(stored);
    await expect(pending).resolves.toBe(signedUrl);
  });

  test.each(["original", "preview"] as const)(
    "allows the visible owner's %s",
    async (kind) => {
      await expect(
        service.signedDesignUrl(customer, {
          designId: id,
          kind,
          expiresIn: 300,
        }),
      ).resolves.toBe(signedUrl);
    },
  );

  test.each([
    customer,
    guest,
    { kind: "public" },
    { kind: "system" },
  ] satisfies DbActor[])(
    "refuses print for $kind before storage",
    async (actor) => {
      await safeError(
        service.signedDesignUrl(actor, {
          designId: id,
          kind: "print",
          expiresIn: 60,
        }),
        "forbidden",
      );
      expect(from).not.toHaveBeenCalled();
    },
  );

  test.each(["public", "system"] as const)(
    "refuses private previews for %s",
    async (kind) => {
      await safeError(
        service.signedDesignUrl(
          { kind },
          {
            designId: id,
            kind: "preview",
            expiresIn: 10,
          },
        ),
        "forbidden",
      );
      expect(from).not.toHaveBeenCalled();
    },
  );

  test.each([
    ["preview", 301],
    ["original", 301],
    ["print", 61],
    ["preview", 0],
    ["preview", -1],
    ["preview", 1.5],
    ["preview", Infinity],
    ["preview", NaN],
    ["print", "60"],
  ])("refuses invalid %s lifetime %s", async (kind, expiresIn) => {
    await safeError(
      service.signedDesignUrl(staff, {
        designId: id,
        kind,
        expiresIn,
      }),
      "invalid_input",
    );
    expect(from).not.toHaveBeenCalled();
  });

  test.each(["unknown", "expired and removed"])(
    "returns a safe typed error for %s design",
    async () => {
      vi.mocked(withDbActor).mockResolvedValue(undefined);
      await safeError(
        service.signedDesignUrl(customer, {
          designId: id,
          kind: "original",
          expiresIn: 300,
        }),
        "design_unavailable",
      );
      expect(from).not.toHaveBeenCalled();
    },
  );

  test("refuses caller-supplied keys rather than using them", async () => {
    await safeError(
      service.signedDesignUrl(customer, {
        designId: id,
        kind: "original",
        expiresIn: 300,
        key: `designs/${otherId}/original`,
      }),
      "invalid_input",
    );
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  test.each([
    `designs/${otherId}/original`,
    `designs/${id}/preview`,
    `designs/${id}/../original`,
    `designs/${id}/original/extra`,
    `designs/${id}/%2e%2e/original`,
    null,
  ])("refuses mismatched or missing stored key %s", async (originalFileKey) => {
    vi.mocked(withDbActor).mockResolvedValue({ ...stored, originalFileKey });
    await safeError(
      service.signedDesignUrl(customer, {
        designId: id,
        kind: "original",
        expiresIn: 300,
      }),
      "file_unavailable",
    );
    expect(from).not.toHaveBeenCalled();
  });

  test("refuses a database result for another design", async () => {
    vi.mocked(withDbActor).mockResolvedValue({ ...stored, id: otherId });
    await safeError(
      service.signedDesignUrl(customer, {
        designId: id,
        kind: "original",
        expiresIn: 300,
      }),
      "design_unavailable",
    );
    expect(from).not.toHaveBeenCalled();
  });

  test.each(["returned", "thrown", "empty"] as const)(
    "sanitizes %s provider failures",
    async (mode) => {
      const unsafe = new Error(
        `${stored.originalFileKey} ${signedUrl} fake-storage-credential`,
      );
      if (mode === "thrown") createSignedUrl.mockRejectedValueOnce(unsafe);
      else
        createSignedUrl.mockResolvedValueOnce({
          data: { signedUrl: mode === "empty" ? "" : signedUrl },
          error: mode === "returned" ? unsafe : null,
        });
      await safeError(
        service.signedDesignUrl(customer, {
          designId: id,
          kind: "original",
          expiresIn: 300,
        }),
        "provider_failure",
      );
    },
  );

  test("sanitizes database failures", async () => {
    vi.mocked(withDbActor).mockRejectedValueOnce(
      new Error(stored.originalFileKey),
    );
    await safeError(
      service.signedDesignUrl(customer, {
        designId: id,
        kind: "original",
        expiresIn: 300,
      }),
      "data_failure",
    );
    expect(from).not.toHaveBeenCalled();
  });

  test.each(["not-a-uuid", `${id}/../${otherId}`])(
    "refuses invalid design id %s",
    async (designId) => {
      await safeError(
        service.signedDesignUrl(customer, {
          designId,
          kind: "preview",
          expiresIn: 300,
        }),
        "invalid_input",
      );
      expect(withDbActor).not.toHaveBeenCalled();
    },
  );
});

describe("productImageUrl", () => {
  test("returns a public product image URL only", () => {
    expect(
      service.productImageUrl("product-images", "catalogue/photo.jpg"),
    ).toBe(publicUrl);
    expect(from).toHaveBeenCalledExactlyOnceWith("product-images");
    expect(getPublicUrl).toHaveBeenCalledExactlyOnceWith("catalogue/photo.jpg");
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  test.each(["customer-originals", "customer-previews", "print-files"])(
    "never exposes a public URL from %s",
    (bucket) => {
      expect(() =>
        service.productImageUrl(bucket, stored.originalFileKey),
      ).toThrow(StorageError);
      expect(getPublicUrl).not.toHaveBeenCalled();
      expect(from).not.toHaveBeenCalled();
    },
  );

  test.each([
    "../secret",
    "a/../secret",
    "/secret",
    "a/%2e%2e/secret",
    "a\\secret",
    "a?token=x",
  ])("refuses unsafe product key %s", (key) => {
    expect(() => service.productImageUrl("product-images", key)).toThrow(
      StorageError,
    );
    expect(from).not.toHaveBeenCalled();
  });

  test("sanitizes public URL provider failures", () => {
    getPublicUrl.mockImplementationOnce(() => {
      throw new Error(signedUrl);
    });
    expect(() =>
      service.productImageUrl("product-images", "photo.jpg"),
    ).toThrow(StorageError);
    try {
      getPublicUrl.mockImplementationOnce(() => {
        throw new Error(signedUrl);
      });
      service.productImageUrl("product-images", "photo.jpg");
    } catch (error) {
      expect(String(error)).not.toContain(signedUrl);
      expect(error).not.toHaveProperty("cause");
    }
  });
});
