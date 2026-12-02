import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

import type { DbActor } from "@/server/db/actor";
import { withDbActor } from "@/server/db/client";
import { designs } from "@/server/db/schema";
import {
  createStorageService,
  StorageError,
  type StorageClient,
} from "@/server/storage/service";

import { connectAsOwner, type TestTx } from "./db";
import { resetData, seedScenario, type Scenario } from "./fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused_test" },
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => {
    throw new Error("Real storage is forbidden in tests");
  },
}));

const { db, close } = connectAsOwner();
// Reuse the production pool cache with the test database. Only the transaction
// boundary adds SET LOCAL ROLE, because test fixtures use an owner connection.
// Production withDbActor and its actor validation/settings run unchanged.
const appDatabase = {
  transaction<T>(fn: (tx: TestTx) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`set local role mm_app`);
      return fn(tx);
    });
  },
};
Object.assign(globalThis, { __mmDatabase: appDatabase });
afterAll(async () => {
  delete (globalThis as { __mmDatabase?: unknown }).__mmDatabase;
  await close();
});

const signedUrl = "https://storage.invalid/signed?token=synthetic";
type Files = ReturnType<StorageClient["storage"]["from"]>;
const sign = vi.fn<Files["createSignedUrl"]>(async () => ({
  data: { signedUrl },
  error: null,
}));
const from = vi.fn<StorageClient["storage"]["from"]>(() => ({
  createSignedUrl: sign,
  getPublicUrl: () => {
    throw new Error("Private files must never use public URLs");
  },
}));
const service = createStorageService({ storage: { from } });
let s: Scenario;

beforeEach(async () => {
  await resetData(db);
  s = await seedScenario(db);
  // Leave existing shared fixtures unchanged. This suite supplies real keys
  // independently of the production key builder.
  for (const design of [s.designA, s.designB, s.guestDesignA, s.guestDesignB]) {
    await db
      .update(designs)
      .set({
        originalFileKey: `designs/${design.id}/original`,
        previewFileKey: `designs/${design.id}/preview`,
        printFileKey: `designs/${design.id}/print`,
      })
      .where(eq(designs.id, design.id));
  }
});

const customerA = (): DbActor => ({
  kind: "customer",
  customerId: s.customerA.id,
});
const guestA = (): DbActor => ({
  kind: "guest",
  guestSessionHash: s.guestSessionA,
});
const staff = (): DbActor => ({ kind: "staff", adminUserId: s.staff.id });

async function expectUnavailable(operation: Promise<unknown>) {
  const error: unknown = await operation.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(StorageError);
  expect(error).toMatchObject({ code: "design_unavailable" });
  expect(`${String(error)} ${JSON.stringify(error)}`).not.toContain("designs/");
  expect(error).not.toHaveProperty("cause");
  expect(sign).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
}

describe("storage through real database RLS", () => {
  test("runs the production actor helper as mm_app", async () => {
    const rows = await withDbActor(customerA(), (tx) =>
      tx.execute(
        sql`select current_user as role, current_setting('app.actor') as actor`,
      ),
    );
    expect(rows[0]).toMatchObject({ role: "mm_app", actor: "customer" });
  });

  test.each(["original", "preview"] as const)(
    "customer A gets its own %s",
    async (kind) => {
      await expect(
        service.signedDesignUrl(customerA(), {
          designId: s.designA.id,
          kind,
          expiresIn: 300,
        }),
      ).resolves.toBe(signedUrl);
      expect(sign).toHaveBeenCalledExactlyOnceWith(
        `designs/${s.designA.id}/${kind}`,
        300,
      );
    },
  );

  test.each(["original", "preview"] as const)(
    "customer A gets no link to customer B's %s",
    async (kind) => {
      await expectUnavailable(
        service.signedDesignUrl(customerA(), {
          designId: s.designB.id,
          kind,
          expiresIn: 300,
        }),
      );
    },
  );

  test.each(["original", "preview"] as const)(
    "guest gets its own %s only",
    async (kind) => {
      await expect(
        service.signedDesignUrl(guestA(), {
          designId: s.guestDesignA.id,
          kind,
          expiresIn: 300,
        }),
      ).resolves.toBe(signedUrl);
      expect(sign).toHaveBeenCalledExactlyOnceWith(
        `designs/${s.guestDesignA.id}/${kind}`,
        300,
      );
      sign.mockClear();
      from.mockClear();
      await expectUnavailable(
        service.signedDesignUrl(guestA(), {
          designId: s.guestDesignB.id,
          kind,
          expiresIn: 300,
        }),
      );
      await expectUnavailable(
        service.signedDesignUrl(guestA(), {
          designId: s.designA.id,
          kind,
          expiresIn: 300,
        }),
      );
    },
  );

  test("customer without the guest cookie cannot access a guest design", async () => {
    await expectUnavailable(
      service.signedDesignUrl(customerA(), {
        designId: s.guestDesignA.id,
        kind: "original",
        expiresIn: 300,
      }),
    );
  });

  test("customer with its verified guest cookie can access that guest design", async () => {
    await expect(
      service.signedDesignUrl(
        {
          kind: "customer",
          customerId: s.customerA.id,
          guestSessionHash: s.guestSessionA,
        },
        {
          designId: s.guestDesignA.id,
          kind: "original",
          expiresIn: 300,
        },
      ),
    ).resolves.toBe(signedUrl);
  });

  test.each(["staff", "admin"] as const)(
    "%s can sign another owner's print file",
    async (kind) => {
      await expect(
        service.signedDesignUrl(
          {
            kind,
            adminUserId: kind === "staff" ? s.staff.id : s.admin.id,
          },
          {
            designId: s.designB.id,
            kind: "print",
            expiresIn: 60,
          },
        ),
      ).resolves.toBe(signedUrl);
      expect(from).toHaveBeenCalledExactlyOnceWith("print-files");
      expect(sign).toHaveBeenCalledExactlyOnceWith(
        `designs/${s.designB.id}/print`,
        60,
      );
    },
  );

  test.each(["customer", "guest"] as const)(
    "%s cannot sign even its own print file",
    async (kind) => {
      await expect(
        service.signedDesignUrl(kind === "customer" ? customerA() : guestA(), {
          designId: kind === "customer" ? s.designA.id : s.guestDesignA.id,
          kind: "print",
          expiresIn: 60,
        }),
      ).rejects.toMatchObject({ code: "forbidden" });
      expect(sign).not.toHaveBeenCalled();
    },
  );

  test("signs no file when a visible row points at another design's key", async () => {
    await db
      .update(designs)
      .set({
        originalFileKey: `designs/${s.designB.id}/original`,
      })
      .where(eq(designs.id, s.designA.id));
    await expect(
      service.signedDesignUrl(customerA(), {
        designId: s.designA.id,
        kind: "original",
        expiresIn: 300,
      }),
    ).rejects.toMatchObject({ code: "file_unavailable" });
    expect(sign).not.toHaveBeenCalled();
  });

  test("does not synthesize a key when the row has no preview", async () => {
    await db
      .update(designs)
      .set({ previewFileKey: null })
      .where(eq(designs.id, s.designA.id));
    await expect(
      service.signedDesignUrl(customerA(), {
        designId: s.designA.id,
        kind: "preview",
        expiresIn: 300,
      }),
    ).rejects.toMatchObject({ code: "file_unavailable" });
    expect(sign).not.toHaveBeenCalled();
  });

  test("unknown design returns a typed error with no key", async () => {
    await expectUnavailable(
      service.signedDesignUrl(staff(), {
        designId: "11111111-1111-4111-8111-111111111111",
        kind: "original",
        expiresIn: 300,
      }),
    );
  });

  test("expired design removed by cleanup returns a typed error with no key", async () => {
    // There is no expires_at column or retention job yet. Simulate its result,
    // not a new expiry policy: remove the unreferenced guest design.
    await db.delete(designs).where(eq(designs.id, s.guestDesignB.id));
    await expectUnavailable(
      service.signedDesignUrl(
        {
          kind: "guest",
          guestSessionHash: s.guestSessionB,
        },
        {
          designId: s.guestDesignB.id,
          kind: "original",
          expiresIn: 300,
        },
      ),
    );
  });
});
