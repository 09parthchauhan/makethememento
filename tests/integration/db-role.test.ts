import { sql, type SQL } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import { withDbActor } from "@/server/db/client";
import { customers } from "@/server/db/schema";

import { connectAsOwner, type TestTx } from "./db";
import { resetData, seedScenario } from "./fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  env: { DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused_test" },
}));

const { db, close } = connectAsOwner();
afterAll(close);

class RollbackSignal extends Error {}

/**
 * Points the production pool cache at the owner test connection. Each
 * transaction first runs `setup` (creating throwaway roles and switching to
 * one), then the production withDbActor body, and always rolls back, so the
 * cluster-wide roles never outlive the test.
 */
function connectAs(setup: SQL[]): void {
  const appDatabase = {
    async transaction<T>(fn: (tx: TestTx) => Promise<T>): Promise<T> {
      let result: { value: T } | undefined;
      try {
        await db.transaction(async (tx) => {
          for (const statement of setup) {
            await tx.execute(statement);
          }
          result = { value: await fn(tx) };
          throw new RollbackSignal();
        });
      } catch (error) {
        if (!(error instanceof RollbackSignal)) throw error;
      }
      if (!result) throw new Error("transaction finished without a result");
      return result.value;
    },
  };
  Object.assign(globalThis, { __mmDatabase: appDatabase });
}

beforeEach(async () => {
  await resetData(db);
  await seedScenario(db);
});
afterEach(() => {
  delete (globalThis as { __mmDatabase?: unknown }).__mmDatabase;
});

async function expectRefused(): Promise<void> {
  const callback = vi.fn(async () => "ran");
  const error: unknown = await withDbActor({ kind: "public" }, callback).catch(
    (caught: unknown) => caught,
  );
  expect(error).toMatchObject({
    name: "DatabaseRoleError",
    message: "Database role is not permitted.",
  });
  expect(error).not.toHaveProperty("cause");
  expect(callback).not.toHaveBeenCalled();
}

const role = (name: string, attributes: string) =>
  sql.raw(`create role ${name} nologin ${attributes}`);
const grantApp = (name: string, inherit = true) =>
  sql.raw(`grant mm_app to ${name} with inherit ${inherit ? "true" : "false"}`);
const switchTo = (name: string) => sql.raw(`set local role ${name}`);

describe("withDbActor role gate on a real database", () => {
  test("refuses the owner connection that has not assumed the app role", async () => {
    connectAs([]);
    await expectRefused();
  });

  test("refuses a superuser even when it is a member of mm_app", async () => {
    connectAs([
      role("mm_gate_super", "superuser"),
      grantApp("mm_gate_super"),
      switchTo("mm_gate_super"),
    ]);
    await expectRefused();
  });

  test("refuses a BYPASSRLS role even when it is a member of mm_app", async () => {
    connectAs([
      role("mm_gate_bypass", "nosuperuser bypassrls"),
      grantApp("mm_gate_bypass"),
      switchTo("mm_gate_bypass"),
    ]);
    await expectRefused();
  });

  test("refuses a plain role that is not a member of mm_app", async () => {
    connectAs([
      role("mm_gate_outsider", "nosuperuser nobypassrls"),
      switchTo("mm_gate_outsider"),
    ]);
    await expectRefused();
  });

  test("refuses a member that cannot use mm_app's privileges", async () => {
    connectAs([
      role("mm_gate_noinherit", "nosuperuser nobypassrls"),
      grantApp("mm_gate_noinherit", false),
      switchTo("mm_gate_noinherit"),
    ]);
    await expectRefused();
  });

  test("allows a production-shaped member of mm_app, with RLS in force", async () => {
    connectAs([
      role("mm_gate_login", "nosuperuser nobypassrls"),
      grantApp("mm_gate_login"),
      switchTo("mm_gate_login"),
    ]);
    const seen = await withDbActor({ kind: "public" }, async (tx) => ({
      who: await tx.execute(
        sql`select current_user as role, current_setting('app.actor') as actor`,
      ),
      customers: await tx.select({ id: customers.id }).from(customers),
    }));
    expect(seen.who[0]).toEqual({ role: "mm_gate_login", actor: "public" });
    expect(seen.customers).toEqual([]);
  });

  test("allows the test fixture that assumes mm_app itself", async () => {
    connectAs([switchTo("mm_app")]);
    const rows = await withDbActor({ kind: "public" }, (tx) =>
      tx.execute(sql`select current_user as role`),
    );
    expect(rows[0]).toEqual({ role: "mm_app" });
  });
});
