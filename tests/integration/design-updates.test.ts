import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import type { DbActor } from "@/server/db/actor";
import { designs } from "@/server/db/schema";

import { asApp, connectAsOwner, expectPgError, SQLSTATE } from "./db";
import { resetData, seedScenario, type Scenario } from "./fixtures";

const { db, close } = connectAsOwner();
afterAll(close);

let s: Scenario;
beforeEach(async () => {
  await resetData(db);
  s = await seedScenario(db);
});

type Owner = { label: string; actor: () => DbActor; design: () => string };

// Every actor allowed to update designs through row-level security. Grants
// are per role, so the system actor is held to the same columns.
const owners: Owner[] = [
  {
    label: "customer",
    actor: () => ({ kind: "customer", customerId: s.customerA.id }),
    design: () => s.designA.id,
  },
  {
    label: "guest",
    actor: () => ({ kind: "guest", guestSessionHash: s.guestSessionA }),
    design: () => s.guestDesignA.id,
  },
  {
    label: "system",
    actor: () => ({ kind: "system" }),
    design: () => s.designA.id,
  },
];

const immutable = {
  original_file_key: (id: string) => ({
    originalFileKey: `designs/${id}/forged-original`,
  }),
  preview_file_key: (id: string) => ({
    previewFileKey: `designs/${id}/forged-preview`,
  }),
  print_file_key: (id: string) => ({
    printFileKey: `designs/${id}/forged-print`,
  }),
  id: () => ({ id: "00000000-0000-4000-8000-000000000001" }),
  product_size_id: () => ({ productSizeId: s.inactiveSize.id }),
  created_at: () => ({ createdAt: new Date("2000-01-01T00:00:00Z") }),
} as const;

const cases = owners.flatMap((owner) =>
  Object.keys(immutable).map((column) => [owner.label, column, owner] as const),
);

describe("design updates through mm_app", () => {
  test.each(cases)(
    "%s cannot change %s on its own design",
    async (_label, column, owner) => {
      const id = owner.design();
      const values = immutable[column as keyof typeof immutable](id);
      await expectPgError(
        asApp(db, owner.actor(), (tx) =>
          tx.update(designs).set(values).where(eq(designs.id, id)),
        ),
        SQLSTATE.insufficientPrivilege,
      );
    },
  );

  test("file keys stay unchanged after a refused update", async () => {
    await expectPgError(
      asApp(db, { kind: "customer", customerId: s.customerA.id }, (tx) =>
        tx
          .update(designs)
          .set({ originalFileKey: "designs/other/original" })
          .where(eq(designs.id, s.designA.id)),
      ),
      SQLSTATE.insufficientPrivilege,
    );
    const [row] = await db
      .select({ key: designs.originalFileKey })
      .from(designs)
      .where(eq(designs.id, s.designA.id));
    expect(row).toEqual({ key: "designs/fixture/original" });
  });

  test.each(owners)(
    "$label can still edit settings, template and timestamp",
    async (owner) => {
      const changed = await asApp(db, owner.actor(), (tx) =>
        tx
          .update(designs)
          .set({
            editSettings: { zoom: 2, rotation: 90 },
            productTemplateId: s.activeTemplate.id,
            updatedAt: sql`now()`,
          })
          .where(eq(designs.id, owner.design()))
          .returning({
            id: designs.id,
            editSettings: designs.editSettings,
            productTemplateId: designs.productTemplateId,
          }),
      );
      expect(changed).toEqual([
        {
          id: owner.design(),
          editSettings: { zoom: 2, rotation: 90 },
          productTemplateId: s.activeTemplate.id,
        },
      ]);
    },
  );

  test("a signed-in customer can claim their guest session's design", async () => {
    const claimed = await asApp(
      db,
      {
        kind: "customer",
        customerId: s.customerA.id,
        guestSessionHash: s.guestSessionA,
      },
      (tx) =>
        tx
          .update(designs)
          .set({ customerId: s.customerA.id })
          .where(eq(designs.id, s.guestDesignA.id))
          .returning({ id: designs.id, customerId: designs.customerId }),
    );
    expect(claimed).toEqual([
      { id: s.guestDesignA.id, customerId: s.customerA.id },
    ]);
  });
});
