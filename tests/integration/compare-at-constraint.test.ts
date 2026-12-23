import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import { asApp, connectAsOwner, SQLSTATE, type TestTx } from "./db";
import { resetData, seedScenario, type Scenario } from "./fixtures";

// Talks to product_sizes_compare_at_check with raw SQL as mm_app, so none of
// the admin service's own checks can answer first.
const { db, close } = connectAsOwner();
afterAll(close);

let s: Scenario;
beforeEach(async () => {
  await resetData(db);
  s = await seedScenario(db);
});

const CONSTRAINT = "product_sizes_compare_at_check";

type Failure = { code?: string; constraint?: string };

function failureOf(error: unknown): Failure {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (
      typeof current === "object" &&
      "constraint_name" in current &&
      typeof current.constraint_name === "string"
    ) {
      const code =
        "code" in current && typeof current.code === "string"
          ? current.code
          : undefined;
      return { code, constraint: current.constraint_name };
    }
    current =
      typeof current === "object" && "cause" in current
        ? current.cause
        : undefined;
  }
  return {};
}

async function expectCompareAtViolation(
  run: (tx: TestTx) => Promise<unknown>,
): Promise<void> {
  const outcome = await asApp(
    db,
    { kind: "admin", adminUserId: s.admin.id },
    async (tx) => {
      try {
        await run(tx);
        return null;
      } catch (error) {
        return failureOf(error);
      }
    },
  );
  expect(outcome).toEqual({
    code: SQLSTATE.checkViolation,
    constraint: CONSTRAINT,
  });
}

const insertSize = (
  tx: TestTx,
  price: number,
  compareAt: number | null,
  label = "Raw size",
) =>
  tx.execute(sql`
    insert into product_sizes
      (product_id, label, width_in, height_in, price_usd_cents, compare_at_price_usd_cents)
    values (${s.activeProduct.id}, ${label}, 10, 10, ${price}, ${compareAt})
  `);

describe("product_sizes_compare_at_check under the app role", () => {
  test("an insert with a compare-at equal to the price is refused", async () => {
    await expectCompareAtViolation((tx) => insertSize(tx, 4900, 4900));
  });

  test("an insert with a compare-at below the price is refused", async () => {
    await expectCompareAtViolation((tx) => insertSize(tx, 4900, 4000));
  });

  test("an insert with a compare-at above 1,000,000 cents is refused", async () => {
    await expectCompareAtViolation((tx) => insertSize(tx, 4900, 1_000_001));
  });

  test("raising the price alone to the compare-at is refused", async () => {
    await expectCompareAtViolation(async (tx) => {
      await insertSize(tx, 4900, 9800);
      await tx.execute(sql`
        update product_sizes set price_usd_cents = 9800 where label = 'Raw size'
      `);
    });
  });

  test("raising the price alone above the compare-at is refused", async () => {
    await expectCompareAtViolation(async (tx) => {
      await insertSize(tx, 4900, 9800);
      await tx.execute(sql`
        update product_sizes set price_usd_cents = 12000 where label = 'Raw size'
      `);
    });
  });

  test("moving the compare-at below the price is refused", async () => {
    await expectCompareAtViolation(async (tx) => {
      await insertSize(tx, 4900, 9800);
      await tx.execute(sql`
        update product_sizes set compare_at_price_usd_cents = 4000 where label = 'Raw size'
      `);
    });
  });

  test("a valid compare-at is accepted, so the refusals above come from the check", async () => {
    const rows = await asApp(
      db,
      { kind: "admin", adminUserId: s.admin.id },
      async (tx) => {
        await insertSize(tx, 4900, 1_000_000);
        return tx.execute(sql`
          select compare_at_price_usd_cents as v from product_sizes where label = 'Raw size'
        `);
      },
    );
    expect(rows).toHaveLength(1);
  });
});
