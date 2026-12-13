import { describe, expect, test, vi } from "vitest";

import {
  setupStorage,
  StorageSetupError,
  type BucketSetupClient,
} from "../../scripts/setup-storage.mjs";

// No script process is launched. Importing the module must not construct a
// provider; every operation below uses an in-memory client.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => {
    throw new Error("Real storage is forbidden in tests");
  },
}));

const environment: {
  STORAGE_URL: string;
  STORAGE_KEY: string;
  MOCK_MODE?: string;
} = {
  STORAGE_URL: "https://storage.example.test",
  STORAGE_KEY: "synthetic-setup-key",
};
const wanted = [
  { name: "product-images", public: true },
  { name: "customer-originals", public: false },
  { name: "customer-previews", public: false },
  { name: "print-files", public: false },
];

function fixture(initial = wanted) {
  const buckets = new Map(
    initial.map((bucket) => [bucket.name, { ...bucket }]),
  );
  const actions: { action: string; name: string; public: boolean }[] = [];
  const client: BucketSetupClient = {
    storage: {
      listBuckets: vi.fn(async () => ({
        data: [...buckets.values()],
        error: null,
      })),
      createBucket: vi.fn(async (name, options) => {
        actions.push({ action: "create", name, public: options.public });
        buckets.set(name, { name, public: options.public });
        return { error: null };
      }),
      updateBucket: vi.fn(async (name, options) => {
        actions.push({ action: "update", name, public: options.public });
        buckets.set(name, { name, public: options.public });
        return { error: null };
      }),
    },
  };
  const factory = vi.fn(async () => client);
  const output: string[] = [];
  const run = (argv = ["--confirm"], env = environment) =>
    setupStorage({
      argv,
      environment: env,
      createStorageClient: factory,
      log: (line) => {
        output.push(line);
      },
    });
  return { run, client, factory, output, actions };
}

describe("storage setup with fake clients only", () => {
  test("refuses without --confirm before reading credentials or creating a client", async () => {
    const f = fixture();
    await expect(
      f.run([], {
        get STORAGE_URL(): string {
          throw new Error("must not read URL");
        },
        get STORAGE_KEY(): string {
          throw new Error("must not read key");
        },
      }),
    ).rejects.toBeInstanceOf(StorageSetupError);
    expect(f.factory).not.toHaveBeenCalled();
    expect(f.actions).toEqual([]);
    expect(f.output).toEqual([]);
  });

  test("refuses mock mode before confirming or creating a Supabase client", async () => {
    const f = fixture();
    await expect(
      f.run(["--confirm"], { ...environment, MOCK_MODE: "true" }),
    ).rejects.toThrow("Operator commands require MOCK_MODE to be disabled.");
    expect(f.factory).not.toHaveBeenCalled();
    expect(f.actions).toEqual([]);
    expect(f.output).toEqual([]);
  });

  test.each([
    "https://storage.invalid",
    "https://invalid",
    "https://STORAGE.INVALID.",
    "https://deep.storage.invalid/path",
    "ftp://storage.example.test",
    "not-a-url",
    "https://user:password@storage.example.test",
  ])(
    "refuses unsafe host or URL %s before constructing a client",
    async (url) => {
      const f = fixture();
      await expect(
        f.run(["--confirm"], {
          ...environment,
          STORAGE_URL: url,
        }),
      ).rejects.toBeInstanceOf(StorageSetupError);
      expect(f.factory).not.toHaveBeenCalled();
    },
  );

  test.each(["STORAGE_URL", "STORAGE_KEY"] as const)(
    "requires shell %s",
    async (name) => {
      const f = fixture();
      await expect(
        f.run(["--confirm"], { ...environment, [name]: " " }),
      ).rejects.toBeInstanceOf(StorageSetupError);
      expect(f.factory).not.toHaveBeenCalled();
    },
  );

  test("creates all four missing buckets with correct visibility", async () => {
    const f = fixture([]);
    await f.run();
    expect(f.actions).toEqual([
      { action: "create", name: "product-images", public: true },
      { action: "create", name: "customer-originals", public: false },
      { action: "create", name: "customer-previews", public: false },
      { action: "create", name: "print-files", public: false },
    ]);
    expect(f.output).toEqual(wanted.map((b) => `${b.name} created`));
    expect(f.factory).toHaveBeenCalledExactlyOnceWith(
      environment.STORAGE_URL,
      environment.STORAGE_KEY,
    );
  });

  test("repairs visibility, leaves other buckets alone, and repeats without writes", async () => {
    const f = fixture([
      { name: "product-images", public: false },
      { name: "customer-originals", public: true },
      { name: "customer-previews", public: true },
      { name: "print-files", public: true },
      { name: "unrelated", public: true },
    ]);
    await f.run();
    expect(f.actions).toEqual([
      { action: "update", name: "product-images", public: true },
      { action: "update", name: "customer-originals", public: false },
      { action: "update", name: "customer-previews", public: false },
      { action: "update", name: "print-files", public: false },
    ]);
    f.actions.length = 0;
    f.output.length = 0;
    await f.run();
    expect(f.actions).toEqual([]);
    expect(f.output).toEqual(wanted.map((b) => `${b.name} unchanged`));
  });

  test("is idempotent after creating missing buckets", async () => {
    const f = fixture([]);
    await f.run();
    f.actions.length = 0;
    await f.run();
    expect(f.actions).toEqual([]);
  });

  test.each(["factory", "list", "create", "update"] as const)(
    "sanitizes a %s failure without printing credentials or provider data",
    async (stage) => {
      const f = fixture(
        stage === "update"
          ? wanted.map((b) => ({ ...b, public: !b.public }))
          : [],
      );
      const unsafe = new Error(
        `${environment.STORAGE_KEY} designs/private/original https://private.invalid/?token=x`,
      );
      if (stage === "factory") f.factory.mockRejectedValueOnce(unsafe);
      if (stage === "list")
        vi.mocked(f.client.storage.listBuckets).mockResolvedValueOnce({
          data: null,
          error: unsafe,
        });
      if (stage === "create")
        vi.mocked(f.client.storage.createBucket).mockResolvedValueOnce({
          error: unsafe,
        });
      if (stage === "update")
        vi.mocked(f.client.storage.updateBucket).mockRejectedValueOnce(unsafe);
      const error: unknown = await f.run().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(StorageSetupError);
      expect(error).not.toHaveProperty("cause");
      const output = `${String(error)} ${JSON.stringify(error)} ${f.output.join("\n")}`;
      for (const value of [
        environment.STORAGE_KEY,
        "designs/private",
        "token=x",
      ]) {
        expect(output).not.toContain(value);
      }
      for (const line of f.output) {
        expect(line).toMatch(
          /^(product-images|customer-originals|customer-previews|print-files) (created|updated|unchanged)$/,
        );
      }
    },
  );

  test("normal output contains only bucket names and actions, never the shell key", async () => {
    const f = fixture();
    await f.run();
    expect(f.output).toEqual([
      "product-images unchanged",
      "customer-originals unchanged",
      "customer-previews unchanged",
      "print-files unchanged",
    ]);
    expect(f.output.join("\n")).not.toContain(environment.STORAGE_KEY);
  });
});
