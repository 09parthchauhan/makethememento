import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  adminAuditLog,
  adminUsers,
  products,
  productSizes,
} from "@/server/db/schema";

import { requireTestDatabaseUrl } from "./database-url";
import { connectAsOwner } from "./db";
import { resetData } from "./fixtures";

const { db, close } = connectAsOwner();
const LOGIN = "mm_import_script_login";
const PASSWORD = "import-script-test-pw-9f3a";
let adminId = "";
let loginUrl = "";
let otherDatabaseUrl = "";

function urlFor(user: string, password: string, database?: string): string {
  const url = new URL(requireTestDatabaseUrl());
  url.username = user;
  url.password = password;
  if (database) url.pathname = `/${database}`;
  return url.toString();
}

beforeAll(async () => {
  await db.execute(sql.raw(`drop owned by ${LOGIN}`)).catch(() => {});
  await db.execute(sql.raw(`drop role if exists ${LOGIN}`));
  await db.execute(
    sql.raw(
      `create role ${LOGIN} login password '${PASSWORD}' nosuperuser nobypassrls`,
    ),
  );
  await db.execute(sql.raw(`grant mm_app to ${LOGIN}`));
  await resetData(db);
  const [row] = await db
    .insert(adminUsers)
    .values({ email: "script-admin@example.test", role: "admin" })
    .returning({ id: adminUsers.id });
  adminId = row?.id ?? "";
  loginUrl = urlFor(LOGIN, PASSWORD);
  otherDatabaseUrl = urlFor(LOGIN, PASSWORD, "postgres");
});

afterAll(async () => {
  await db.execute(sql.raw(`drop owned by ${LOGIN}`)).catch(() => {});
  await db.execute(sql.raw(`drop role if exists ${LOGIN}`));
  await close();
});

function runScript(args: string[], env: Record<string, string>) {
  return new Promise<{ code: number | null; out: string }>((done) => {
    const child = spawn(
      process.execPath,
      ["scripts/import-catalogue.ts", ...args],
      {
        cwd: resolve(process.cwd()),
        stdio: ["ignore", "pipe", "pipe"],
        // Nothing from the test process or any .env file reaches the script.
        env: {
          NODE_ENV: "test",
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
          ...env,
        },
      },
    );
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.on("close", (code) => done({ code, out }));
  });
}

function expectNoLeaks(out: string) {
  for (const secret of [PASSWORD, LOGIN, "postgresql://", "postgres://"]) {
    expect(out).not.toContain(secret);
  }
}

describe("scripts/import-catalogue.ts", () => {
  test("a dry run needs no database and writes nothing", async () => {
    const result = await runScript([], {
      IMPORT_DATABASE_URL: `postgresql://nobody:${PASSWORD}@127.0.0.1:1/never_test`,
    });
    expect(result.code).toBe(0);
    expect(result.out).toContain("Dry run");
    expect(result.out).toMatch(/create 357/);
    expectNoLeaks(result.out);
    expect(await db.select().from(products)).toHaveLength(0);
  });

  test("a dry run works with no IMPORT_DATABASE_URL at all", async () => {
    expect((await runScript([], {})).code).toBe(0);
  });

  test("--confirm refuses without IMPORT_DATABASE_URL", async () => {
    const result = await runScript(["--confirm"], {
      IMPORT_ADMIN_USER_ID: adminId,
    });
    expect(result.code).not.toBe(0);
    expect(result.out).toContain("IMPORT_DATABASE_URL");
    expect(await db.select().from(products)).toHaveLength(0);
  });

  test("--confirm refuses a database not ending in _test without --target=remote", async () => {
    const result = await runScript(["--confirm"], {
      IMPORT_DATABASE_URL: otherDatabaseUrl,
      IMPORT_ADMIN_USER_ID: adminId,
    });
    expect(result.code).not.toBe(0);
    expect(result.out).toContain("--target=remote");
    expectNoLeaks(result.out);
  });

  test("--confirm without an admin id refuses", async () => {
    const result = await runScript(["--confirm"], {
      IMPORT_DATABASE_URL: loginUrl,
    });
    expect(result.code).not.toBe(0);
    expect(result.out).toContain("IMPORT_ADMIN_USER_ID");
  });

  test("--confirm imports with the app login role, then a re-run is a no-op", async () => {
    const env = {
      IMPORT_DATABASE_URL: loginUrl,
      IMPORT_ADMIN_USER_ID: adminId,
    };
    const first = await runScript(["--confirm"], env);
    expect(first.code, first.out).toBe(0);
    expect(first.out).toContain("created");
    expectNoLeaks(first.out);
    expect(await db.select().from(products)).toHaveLength(15);
    expect(await db.select().from(productSizes)).toHaveLength(357);
    const audits = (await db.select().from(adminAuditLog)).length;

    const second = await runScript(["--confirm"], env);
    expect(second.code, second.out).toBe(0);
    expect(second.out).toMatch(/unchanged 357/);
    expect((await db.select().from(adminAuditLog)).length).toBe(audits);
  });

  describe("--confirm reports bad rows by row number only", () => {
    const HEADER =
      "product_slug,product_name,category_slug,purchase_mode,product_type_hint,size_label,height_in,width_in,price_cents,compare_at_price_cents,attributes_json,sort_order";
    const file = resolve(
      process.cwd(),
      "data/catalogue/zz-confirm-bad-row.test.csv",
    );
    afterAll(() => rmSync(file, { force: true }));

    function writeCsv(row: string) {
      writeFileSync(file, `${HEADER}\n${row}\n`);
    }
    const args = [
      "--confirm",
      "--file=data/catalogue/zz-confirm-bad-row.test.csv",
    ];

    test("a CSV problem names the row and shows no connection detail", async () => {
      writeCsv(
        "bad-row,Bad Row,personalized-gifts,buy,x,Label,1,1,notmoney,,{},1",
      );
      const result = await runScript(args, {
        IMPORT_DATABASE_URL: loginUrl,
        IMPORT_ADMIN_USER_ID: adminId,
      });
      expect(result.code).not.toBe(0);
      expect(result.out).toMatch(/Row 2:/);
      expectNoLeaks(result.out);
      expect(result.out).not.toMatch(/postgres(ql)?:\/\//i);
    });

    test("a plan problem names the row and shows no connection detail", async () => {
      await runScript(["--confirm"], {
        IMPORT_DATABASE_URL: loginUrl,
        IMPORT_ADMIN_USER_ID: adminId,
      });
      // statues is an existing quote product, so a buy row conflicts with it.
      writeCsv(
        "statues,Statues,personalized-gifts,buy,sculpture,Label,1,1,1000,,{},1",
      );
      const result = await runScript(args, {
        IMPORT_DATABASE_URL: loginUrl,
        IMPORT_ADMIN_USER_ID: adminId,
      });
      expect(result.code).not.toBe(0);
      expect(result.out).toMatch(/Row 2: purchase_mode differs/);
      expectNoLeaks(result.out);
      expect(result.out).not.toMatch(/postgres(ql)?:\/\//i);
      expect(await db.select().from(products)).toHaveLength(15);
    });
  });

  test("an owner or superuser connection is refused by the role gate", async () => {
    const result = await runScript(["--confirm"], {
      IMPORT_DATABASE_URL: requireTestDatabaseUrl(),
      IMPORT_ADMIN_USER_ID: adminId,
    });
    expect(result.code).not.toBe(0);
    expectNoLeaks(result.out);
  });
});
