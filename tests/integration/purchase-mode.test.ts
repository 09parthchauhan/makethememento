import { sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

import { actorSettingsQuery, type DbActor } from "@/server/db/actor";

import {
  asApp,
  connectAsOwner,
  expectPgError,
  SQLSTATE,
  type TestTx,
} from "./db";
import { requireTestDatabaseUrl } from "./database-url";
import { resetData, seedScenario, type Scenario } from "./fixtures";

// products.purchase_mode and its database guards (migration
// 0006_products_purchase_mode): a quote product never has an active size,
// for every role including the table owner.
const { db, close } = connectAsOwner();
afterAll(close);

const SIZE_GUARD = "product_sizes_buy_product_only";
const PRODUCT_GUARD = "products_quote_without_active_sizes";

async function ownerRows<T>(query: SQL): Promise<T[]> {
  return (await db.execute(query)) as unknown as T[];
}

async function appRows<T>(tx: TestTx, query: SQL): Promise<T[]> {
  return (await tx.execute(query)) as unknown as T[];
}

async function ownerId(query: SQL): Promise<string> {
  const [row] = await ownerRows<{ id: string }>(query);
  if (!row) throw new Error("purchase-mode fixture returned no row");
  return row.id;
}

/** The constraint name a database error reports, looking through causes. */
function constraintOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (
      typeof current === "object" &&
      "constraint_name" in current &&
      typeof current.constraint_name === "string"
    ) {
      return current.constraint_name;
    }
    current =
      typeof current === "object" && "cause" in current
        ? current.cause
        : undefined;
  }
  return undefined;
}

/** Asserts a check violation (23514) that names the given guard. */
async function expectGuard(operation: Promise<unknown>, guard: string) {
  const error = await operation.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error, `expected ${guard} to refuse`).toBeDefined();
  expect(constraintOf(error)).toBe(guard);
  await expectPgError(Promise.reject(error as Error), SQLSTATE.checkViolation);
}

const GIFTS_ID = "c47e9000-0000-4000-8000-000000000004";

async function seedProducts() {
  const product = (slug: string, mode: "buy" | "quote", active = true) =>
    ownerId(sql`
      insert into products (category_id, slug, name, description, product_type, purchase_mode, active, image_keys)
      values (${GIFTS_ID}, ${slug}, ${slug}, 'Synthetic test product', 'statue', ${mode}, ${active},
        array['products/synthetic/1.webp'])
      returning id
    `);
  const buyId = await product("mode-buy", "buy");
  const archivedOnlyId = await product("mode-buy-archived-sizes", "buy");
  const quoteId = await product("mode-quote", "quote");
  const inactiveQuoteId = await product("mode-quote-inactive", "quote", false);
  const size = (productId: string, label: string, active: boolean) =>
    ownerId(sql`
      insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents, active)
      values (${productId}, ${label}, 10, 10, 4900, ${active}) returning id
    `);
  const buySizeId = await size(buyId, "10 x 10 in", true);
  const archivedSizeId = await size(archivedOnlyId, "10 x 10 in", false);
  return {
    buyId,
    archivedOnlyId,
    quoteId,
    inactiveQuoteId,
    buySizeId,
    archivedSizeId,
  };
}

let s: Scenario;
let p: Awaited<ReturnType<typeof seedProducts>>;
beforeEach(async () => {
  await resetData(db);
  s = await seedScenario(db);
  p = await seedProducts();
});

const admin = (): DbActor => ({ kind: "admin", adminUserId: s.admin.id });
const staff = (): DbActor => ({ kind: "staff", adminUserId: s.staff.id });
const publicActor = (): DbActor => ({ kind: "public" });

const insertSize = (productId: string, active: boolean, label = "New size") =>
  sql`
    insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents, active)
    values (${productId}, ${label}, 5, 5, 1500, ${active})
  `;
const setMode = (productId: string, mode: string) =>
  sql`update products set purchase_mode = ${mode} where id = ${productId} returning id`;

async function modeOf(productId: string): Promise<string | undefined> {
  const [row] = await ownerRows<{ mode: string }>(
    sql`select purchase_mode as mode from products where id = ${productId}`,
  );
  return row?.mode;
}

describe("products.purchase_mode column", () => {
  test("is text, not null, defaulting to 'buy'", async () => {
    const rows = await ownerRows<{
      type: string;
      nullable: string;
      default: string;
    }>(sql`
      select data_type as type, is_nullable as nullable, column_default as default
      from information_schema.columns
      where table_schema = 'public' and table_name = 'products' and column_name = 'purchase_mode'
    `);
    expect(rows).toEqual([
      { type: "text", nullable: "NO", default: "'buy'::text" },
    ]);
  });

  test("a product inserted without a mode is 'buy'", async () => {
    const id = await ownerId(sql`
      insert into products (category_id, slug, name, description, product_type)
      values (${GIFTS_ID}, 'mode-default', 'Default', '', 'mug') returning id
    `);
    expect(await modeOf(id)).toBe("buy");
  });

  test("has the planned check constraint", async () => {
    const rows = await ownerRows<{ definition: string }>(sql`
      select pg_get_constraintdef(oid) as definition from pg_constraint
      where conname = 'products_purchase_mode_check'
    `);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.definition).toMatch(/'buy'.*'quote'/);
  });

  test.each(["rent", "Buy", "QUOTE", ""])(
    "the owner cannot set the mode to %j",
    async (mode) => {
      await expectPgError(
        db.execute(setMode(p.buyId, mode)),
        SQLSTATE.checkViolation,
      );
    },
  );

  test("admin cannot set an unknown mode either", async () => {
    await expectPgError(
      asApp(db, admin(), (tx) => tx.execute(setMode(p.quoteId, "rent"))),
      SQLSTATE.checkViolation,
    );
  });

  test("null is refused", async () => {
    await expectPgError(
      db.execute(
        sql`update products set purchase_mode = null where id = ${p.buyId}`,
      ),
      SQLSTATE.notNullViolation,
    );
  });

  test("mm_app may update purchase_mode", async () => {
    const [row] = await ownerRows<{ ok: boolean }>(sql`
      select has_column_privilege('mm_app', 'public.products', 'purchase_mode', 'UPDATE') as ok
    `);
    expect(row?.ok).toBe(true);
  });

  test("admin can change the mode of a product without active sizes", async () => {
    const changed = await asApp(db, admin(), (tx) =>
      appRows<{ id: string }>(tx, setMode(p.quoteId, "buy")),
    );
    expect(changed).toEqual([{ id: p.quoteId }]);
  });

  test("staff cannot change the mode", async () => {
    const changed = await asApp(db, staff(), (tx) =>
      appRows<{ id: string }>(tx, setMode(p.quoteId, "buy")),
    );
    expect(changed).toEqual([]);
    expect(await modeOf(p.quoteId)).toBe("quote");
  });
});

describe("guard triggers", () => {
  test("exist, are enabled and fire for every role", async () => {
    const rows = await ownerRows<{
      name: string;
      table: string;
      enabled: string;
      definition: string;
    }>(sql`
      select t.tgname as name, c.relname as table, t.tgenabled as enabled,
        pg_get_triggerdef(t.oid) as definition
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where not t.tgisinternal and c.relname in ('products', 'product_sizes')
      order by 1
    `);
    expect(
      rows.map(({ name, table, enabled }) => ({ name, table, enabled })),
    ).toEqual([
      { name: SIZE_GUARD, table: "product_sizes", enabled: "O" },
      { name: PRODUCT_GUARD, table: "products", enabled: "O" },
    ]);
    for (const row of rows) {
      expect(row.definition, row.name).toMatch(/AFTER .* FOR EACH ROW/);
    }
  });

  test("functions are not executable by PUBLIC", async () => {
    const rows = await ownerRows<{ name: string; publicCanRun: boolean }>(sql`
      select proname as name,
        coalesce(bool_or(a.grantee = 0 and a.privilege_type = 'EXECUTE'), false) as "publicCanRun"
      from pg_proc pr
      left join lateral aclexplode(pr.proacl) a on true
      where pr.proname in (${SIZE_GUARD}, ${PRODUCT_GUARD})
      group by proname order by 1
    `);
    expect(rows).toEqual([
      { name: SIZE_GUARD, publicCanRun: false },
      { name: PRODUCT_GUARD, publicCanRun: false },
    ]);
  });
});

describe("a quote product never gets an active size", () => {
  test("admin cannot insert an active size", async () => {
    await expectGuard(
      asApp(db, admin(), (tx) => tx.execute(insertSize(p.quoteId, true))),
      SIZE_GUARD,
    );
  });

  test("the table owner cannot insert an active size", async () => {
    await expectGuard(db.execute(insertSize(p.quoteId, true)), SIZE_GUARD);
  });

  test("an inactive quote product is guarded too", async () => {
    await expectGuard(
      db.execute(insertSize(p.inactiveQuoteId, true)),
      SIZE_GUARD,
    );
  });

  test("an archived size may be inserted, but not activated, by admin and owner", async () => {
    const archivedId = await asApp(db, admin(), async (tx) => {
      const [row] = await appRows<{ id: string }>(
        tx,
        sql`${insertSize(p.quoteId, false)} returning id`,
      );
      return row?.id;
    });
    expect(archivedId).toBeDefined();

    const ownerSizeId = await ownerId(
      sql`${insertSize(p.quoteId, false, "Owner archived")} returning id`,
    );
    const activate = sql`update product_sizes set active = true where id = ${ownerSizeId}`;
    await expectGuard(
      asApp(db, admin(), (tx) => tx.execute(activate)),
      SIZE_GUARD,
    );
    await expectGuard(db.execute(activate), SIZE_GUARD);
  });

  test("the owner cannot move an active size onto a quote product", async () => {
    await expectGuard(
      db.execute(
        sql`update product_sizes set product_id = ${p.quoteId} where id = ${p.buySizeId}`,
      ),
      SIZE_GUARD,
    );
  });

  test("other size edits on a buy product still work", async () => {
    await db.execute(
      sql`update product_sizes set price_usd_cents = 5900 where id = ${p.buySizeId}`,
    );
    await asApp(db, admin(), (tx) => tx.execute(insertSize(p.buyId, true)));
  });
});

describe("upserts and MERGE cannot get around the guards", () => {
  const archivedOnQuote = () =>
    ownerId(
      sql`${insertSize(p.quoteId, false, "Archived upsert")} returning id`,
    );
  const upsertActivate = (id: string) => sql`
    insert into product_sizes (id, product_id, label, width_in, height_in, price_usd_cents, active)
    values (${id}, ${p.quoteId}, 'Archived upsert', 5, 5, 1500, false)
    on conflict (id) do update set active = true
  `;
  const mergeActivate = (id: string) => sql`
    merge into product_sizes s using (select ${id}::uuid as id) v on s.id = v.id
    when matched then update set active = true
  `;
  const mergeInsertActive = () => sql`
    merge into product_sizes s using (select gen_random_uuid() as id) v on s.id = v.id
    when not matched then insert (id, product_id, label, width_in, height_in, price_usd_cents)
      values (v.id, ${p.quoteId}, 'Merged size', 5, 5, 1500)
  `;
  const upsertQuote = () => sql`
    insert into products (id, category_id, slug, name, description, product_type)
    values (${p.buyId}, ${GIFTS_ID}, 'mode-buy', 'mode-buy', '', 'statue')
    on conflict (id) do update set purchase_mode = 'quote'
  `;
  const mergeQuote = () => sql`
    merge into products t using (select ${p.buyId}::uuid as id) v on t.id = v.id
    when matched then update set purchase_mode = 'quote'
  `;

  test("INSERT ... ON CONFLICT DO UPDATE cannot activate a quote product's size", async () => {
    const id = await archivedOnQuote();
    await expectGuard(
      asApp(db, admin(), (tx) => tx.execute(upsertActivate(id))),
      SIZE_GUARD,
    );
    await expectGuard(db.execute(upsertActivate(id)), SIZE_GUARD);
  });

  test("MERGE cannot activate a quote product's size", async () => {
    const id = await archivedOnQuote();
    await expectGuard(
      asApp(db, admin(), (tx) => tx.execute(mergeActivate(id))),
      SIZE_GUARD,
    );
    await expectGuard(db.execute(mergeActivate(id)), SIZE_GUARD);
  });

  test("MERGE cannot insert an active size on a quote product", async () => {
    await expectGuard(
      asApp(db, admin(), (tx) => tx.execute(mergeInsertActive())),
      SIZE_GUARD,
    );
    await expectGuard(db.execute(mergeInsertActive()), SIZE_GUARD);
  });

  test("INSERT ... ON CONFLICT DO UPDATE cannot switch a product with an active size to quote", async () => {
    await expectGuard(
      asApp(db, admin(), (tx) => tx.execute(upsertQuote())),
      PRODUCT_GUARD,
    );
    await expectGuard(db.execute(upsertQuote()), PRODUCT_GUARD);
    expect(await modeOf(p.buyId)).toBe("buy");
  });

  test("MERGE cannot switch a product with an active size to quote", async () => {
    await expectGuard(
      asApp(db, admin(), (tx) => tx.execute(mergeQuote())),
      PRODUCT_GUARD,
    );
    await expectGuard(db.execute(mergeQuote()), PRODUCT_GUARD);
    expect(await modeOf(p.buyId)).toBe("buy");
  });
});

describe("a quote product may hold archived sizes", () => {
  test("switching to quote keeps archived sizes, which admin may still edit while archived", async () => {
    await db.execute(setMode(p.archivedOnlyId, "quote"));
    expect(
      await ownerRows<{ id: string; active: boolean }>(sql`
        select id, active from product_sizes where product_id = ${p.archivedOnlyId}
      `),
    ).toEqual([{ id: p.archivedSizeId, active: false }]);
    const edited = await asApp(db, admin(), (tx) =>
      appRows<{ id: string }>(
        tx,
        sql`update product_sizes set price_usd_cents = 2500, label = 'Still archived'
            where id = ${p.archivedSizeId} returning id`,
      ),
    );
    expect(edited).toEqual([{ id: p.archivedSizeId }]);
  });
});

describe("mm_app cannot use or change the guard functions", () => {
  test("they are SECURITY INVOKER with an empty, pinned search_path", async () => {
    const rows = await ownerRows<{
      name: string;
      definer: boolean;
      config: string[];
    }>(sql`
      select proname as name, prosecdef as definer, proconfig as config from pg_proc
      where proname in (${SIZE_GUARD}, ${PRODUCT_GUARD}) order by 1
    `);
    expect(rows).toEqual([
      { name: SIZE_GUARD, definer: false, config: ['search_path=""'] },
      { name: PRODUCT_GUARD, definer: false, config: ['search_path=""'] },
    ]);
  });

  test.each([
    [
      "call the size guard",
      sql`select public.product_sizes_buy_product_only()`,
    ],
    [
      "call the product guard",
      sql`select public.products_quote_without_active_sizes()`,
    ],
    [
      "replace the size guard",
      sql.raw(
        "create or replace function public.product_sizes_buy_product_only() returns trigger language plpgsql as $$ begin return null; end $$",
      ),
    ],
    [
      "replace the product guard",
      sql.raw(
        "create or replace function public.products_quote_without_active_sizes() returns trigger language plpgsql as $$ begin return null; end $$",
      ),
    ],
    [
      "drop the size guard function",
      sql`drop function public.product_sizes_buy_product_only() cascade`,
    ],
    [
      "drop the product guard function",
      sql`drop function public.products_quote_without_active_sizes() cascade`,
    ],
    [
      "drop the size guard trigger",
      sql`drop trigger product_sizes_buy_product_only on public.product_sizes`,
    ],
    [
      "drop the product guard trigger",
      sql`drop trigger products_quote_without_active_sizes on public.products`,
    ],
    [
      "disable the size guard trigger",
      sql`alter table public.product_sizes disable trigger product_sizes_buy_product_only`,
    ],
  ])("admin actor cannot %s", async (_label, statement) => {
    await expectPgError(
      asApp(db, admin(), (tx) => tx.execute(statement)),
      SQLSTATE.insufficientPrivilege,
    );
  });
});

describe("a product cannot switch to quote while it has an active size", () => {
  test("admin is refused", async () => {
    await expectGuard(
      asApp(db, admin(), (tx) => tx.execute(setMode(p.buyId, "quote"))),
      PRODUCT_GUARD,
    );
    expect(await modeOf(p.buyId)).toBe("buy");
  });

  test("the table owner is refused", async () => {
    await expectGuard(db.execute(setMode(p.buyId, "quote")), PRODUCT_GUARD);
    expect(await modeOf(p.buyId)).toBe("buy");
  });

  test("a product with only archived sizes may switch, by admin and owner", async () => {
    const changed = await asApp(db, admin(), (tx) =>
      appRows<{ id: string }>(tx, setMode(p.archivedOnlyId, "quote")),
    );
    expect(changed).toEqual([{ id: p.archivedOnlyId }]);
    await db.execute(setMode(p.archivedOnlyId, "quote"));
    expect(await modeOf(p.archivedOnlyId)).toBe("quote");
  });

  test("after archiving its last active size, a product may switch", async () => {
    await db.execute(
      sql`update product_sizes set active = false where product_id = ${p.buyId}`,
    );
    await db.execute(setMode(p.buyId, "quote"));
    expect(await modeOf(p.buyId)).toBe("quote");
  });

  test("an update that keeps the mode does not trip the guard", async () => {
    await db.execute(
      sql`update products set purchase_mode = 'buy', name = 'Renamed' where id = ${p.buyId}`,
    );
  });

  test("a product can be created directly in quote mode", async () => {
    await asApp(db, admin(), (tx) =>
      tx.execute(sql`
        insert into products (category_id, slug, name, description, product_type, purchase_mode)
        values (${GIFTS_ID}, 'mode-new-quote', 'New quote', '', 'statue', 'quote')
      `),
    );
  });
});

describe("concurrent size insert and mode switch", () => {
  const connect = () =>
    postgres(requireTestDatabaseUrl(), {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });
  const pause = (ms: number) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });

  test("a switch waits for an uncommitted active size, then is refused", async () => {
    const a = connect();
    const b = connect();
    try {
      await a.unsafe("begin");
      await a`insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
              values (${p.archivedOnlyId}, 'Racing size', 5, 5, 1500)`;
      let settled = false;
      const switching =
        b`update products set purchase_mode = 'quote' where id = ${p.archivedOnlyId}`
          .then(() => "switched")
          .catch((error: unknown) => error)
          .finally(() => {
            settled = true;
          });
      await pause(300);
      expect(settled, "the switch must wait for the size insert").toBe(false);
      await a.unsafe("commit");
      const outcome = await switching;
      expect(constraintOf(outcome)).toBe(PRODUCT_GUARD);
    } finally {
      await a.end();
      await b.end();
    }
    expect(await modeOf(p.archivedOnlyId)).toBe("buy");
  });

  test("a size insert waits for an uncommitted switch, then is refused", async () => {
    const a = connect();
    const b = connect();
    try {
      await a.unsafe("begin");
      await a`update products set purchase_mode = 'quote' where id = ${p.archivedOnlyId}`;
      let settled = false;
      const inserting =
        b`insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
                          values (${p.archivedOnlyId}, 'Racing size', 5, 5, 1500)`
          .then(() => "inserted")
          .catch((error: unknown) => error)
          .finally(() => {
            settled = true;
          });
      await pause(300);
      expect(settled, "the insert must wait for the switch").toBe(false);
      await a.unsafe("commit");
      const outcome = await inserting;
      expect(constraintOf(outcome)).toBe(SIZE_GUARD);
    } finally {
      await a.end();
      await b.end();
    }
    const [row] = await ownerRows<{ count: number }>(sql`
      select count(*)::int as count from product_sizes
      where product_id = ${p.archivedOnlyId} and active
    `);
    expect(row?.count).toBe(0);
  });
});

type Isolation = "read committed" | "repeatable read" | "serializable";
type RawClient = ReturnType<typeof postgres>;

const connectRaw = (): RawClient =>
  postgres(requireTestDatabaseUrl(), {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });

/** Opens a transaction at the given isolation, as mm_app with the actor, or as the owner when actor is null. */
async function beginAs(
  client: RawClient,
  isolation: Isolation,
  actor: DbActor | null,
): Promise<void> {
  await client.unsafe(`begin isolation level ${isolation}`);
  if (actor) {
    await client.unsafe("set local role mm_app");
    await drizzle(client).execute(actorSettingsQuery(actor));
  }
}

async function withRaw<T>(
  isolation: Isolation,
  actor: DbActor | null,
  fn: (client: RawClient) => Promise<T>,
): Promise<T> {
  const client = connectRaw();
  try {
    await beginAs(client, isolation, actor);
    return await fn(client);
  } finally {
    await client.unsafe("rollback").catch(() => undefined);
    await client.end();
  }
}

// A REPEATABLE READ snapshot cannot see a size or mode switch that another
// transaction commits while this one waits on the product row lock, so the
// guards refuse their writes under REPEATABLE READ outright.
describe("repeatable read transactions", () => {
  const owner = null;

  test.each([
    ["admin", () => admin()],
    ["owner", () => owner],
  ])(
    "%s cannot add an active size, even to a buy product",
    async (_who, actor) => {
      await withRaw("repeatable read", actor(), (c) =>
        expectGuard(
          c`insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
          values (${p.buyId}, 'RR size', 5, 5, 1500)`,
          SIZE_GUARD,
        ),
      );
    },
  );

  test.each([
    ["admin", () => admin()],
    ["owner", () => owner],
  ])("%s cannot activate an archived size", async (_who, actor) => {
    await withRaw("repeatable read", actor(), (c) =>
      expectGuard(
        c`update product_sizes set active = true where id = ${p.archivedSizeId}`,
        SIZE_GUARD,
      ),
    );
  });

  test.each([
    ["admin", () => admin()],
    ["owner", () => owner],
  ])(
    "%s cannot switch a product to quote, even with no active size",
    async (_who, actor) => {
      await withRaw("repeatable read", actor(), (c) =>
        expectGuard(
          c`update products set purchase_mode = 'quote' where id = ${p.archivedOnlyId}`,
          PRODUCT_GUARD,
        ),
      );
    },
  );

  test("other catalogue writes still work under repeatable read", async () => {
    await withRaw("repeatable read", admin(), async (c) => {
      await c`update product_sizes set price_usd_cents = 5900 where id = ${p.buySizeId}`;
      await c`update product_sizes set active = false where id = ${p.buySizeId}`;
      await c`insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents, active)
              values (${p.buyId}, 'RR archived', 5, 5, 1500, false)`;
      await c`update products set purchase_mode = 'buy', name = 'Renamed' where id = ${p.quoteId}`;
    });
  });

  test.each<[Isolation]>([["read committed"], ["serializable"]])(
    "%s still allows adding an active size and switching a size-less product",
    async (isolation) => {
      await withRaw(isolation, admin(), async (c) => {
        await c`insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
                values (${p.buyId}, 'Allowed size', 5, 5, 1500)`;
        const switched =
          await c`update products set purchase_mode = 'quote' where id = ${p.archivedOnlyId} returning id`;
        expect(switched).toHaveLength(1);
      });
    },
  );

  test("a repeatable read switch racing a committed active size cannot commit", async () => {
    const a = connectRaw();
    const b = connectRaw();
    try {
      await beginAs(a, "read committed", admin());
      await a`insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
              values (${p.archivedOnlyId}, 'Racing size', 5, 5, 1500)`;
      await beginAs(b, "repeatable read", admin());
      await b`select 1`;
      let settled = false;
      const switching =
        b`update products set purchase_mode = 'quote' where id = ${p.archivedOnlyId}`
          .then(
            () => undefined,
            (error: unknown) => error,
          )
          .finally(() => {
            settled = true;
          });
      await pause(300);
      expect(settled, "the switch must wait for the size insert").toBe(false);
      await a.unsafe("commit");
      const outcome = await switching;
      await expectGuard(Promise.reject(outcome as Error), PRODUCT_GUARD);
      await b.unsafe("rollback");
    } finally {
      await a.end();
      await b.end();
    }
    expect(await modeOf(p.archivedOnlyId)).toBe("buy");
    expect(await activeSizeCount(p.archivedOnlyId)).toBe(1);
  });

  test("a repeatable read size insert racing an uncommitted switch cannot commit", async () => {
    const a = connectRaw();
    const b = connectRaw();
    try {
      await beginAs(a, "read committed", admin());
      await a`update products set purchase_mode = 'quote' where id = ${p.archivedOnlyId}`;
      await beginAs(b, "repeatable read", admin());
      await b`select 1`;
      const inserting =
        b`insert into product_sizes (product_id, label, width_in, height_in, price_usd_cents)
                          values (${p.archivedOnlyId}, 'Racing size', 5, 5, 1500)`.then(
          () => undefined,
          (error: unknown) => error,
        );
      await a.unsafe("commit");
      const outcome = await inserting;
      await expectGuard(Promise.reject(outcome as Error), SIZE_GUARD);
      await b.unsafe("rollback");
    } finally {
      await a.end();
      await b.end();
    }
    expect(await modeOf(p.archivedOnlyId)).toBe("quote");
    expect(await activeSizeCount(p.archivedOnlyId)).toBe(0);
  });
});

const pause = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function activeSizeCount(productId: string): Promise<number> {
  const [row] = await ownerRows<{ count: number }>(sql`
    select count(*)::int as count from product_sizes
    where product_id = ${productId} and active
  `);
  return row?.count ?? -1;
}

describe("row-level security is unchanged by purchase mode", () => {
  test("catalogue policies are exactly the planned ones", async () => {
    const rows = await ownerRows<{ table: string; policy: string }>(sql`
      select tablename as table, policyname as policy from pg_policies
      where schemaname = 'public'
        and tablename in ('categories', 'products', 'product_sizes', 'product_templates')
      order by 1, 2
    `);
    expect(rows).toEqual([
      { table: "categories", policy: "categories_admin_all" },
      { table: "categories", policy: "categories_staff_select" },
      { table: "categories", policy: "categories_visible_select" },
      { table: "product_sizes", policy: "product_sizes_admin_all" },
      { table: "product_sizes", policy: "product_sizes_select" },
      { table: "product_templates", policy: "product_templates_admin_all" },
      { table: "product_templates", policy: "product_templates_select" },
      { table: "products", policy: "products_active_select" },
      { table: "products", policy: "products_admin_all" },
      { table: "products", policy: "products_staff_select" },
    ]);
  });

  test("public sees an active quote product without sizes, but not an inactive one", async () => {
    const seen = await asApp(db, publicActor(), (tx) =>
      appRows<{ id: string; mode: string }>(
        tx,
        sql`select id, purchase_mode as mode from products
            where id in (${p.quoteId}, ${p.inactiveQuoteId}) order by id`,
      ),
    );
    expect(seen).toEqual([{ id: p.quoteId, mode: "quote" }]);
  });

  test("public never sees an archived size of a quote product; staff does", async () => {
    const archivedId = await ownerId(
      sql`${insertSize(p.quoteId, false)} returning id`,
    );
    const query = sql`select id from product_sizes where id = ${archivedId}`;
    expect(await asApp(db, publicActor(), (tx) => appRows(tx, query))).toEqual(
      [],
    );
    expect(await asApp(db, staff(), (tx) => appRows(tx, query))).toEqual([
      { id: archivedId },
    ]);
  });
});
