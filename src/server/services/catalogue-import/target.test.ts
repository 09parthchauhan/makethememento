import { describe, expect, test } from "vitest";

import {
  ImportTargetError,
  maskIdentifier,
  parseImportFlags,
  resolveImportAdminId,
  resolveImportTarget,
} from "./target";

const SECRET = "hunter2-very-secret";
const url = (db: string, host = "db.internal-host.example") =>
  `postgresql://importer:${SECRET}@${host}:5432/${db}`;

function refusal(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ImportTargetError);
    return (error as Error).message;
  }
  throw new Error("expected a refusal");
}

describe("parseImportFlags", () => {
  test("defaults to a dry run", () => {
    expect(parseImportFlags([])).toEqual({ confirm: false, remote: false });
  });
  test("reads --confirm and --target=remote", () => {
    expect(parseImportFlags(["--confirm", "--target=remote"])).toEqual({
      confirm: true,
      remote: true,
    });
  });
  test("rejects unknown flags and target values", () => {
    expect(() => parseImportFlags(["--force"])).toThrow(ImportTargetError);
    expect(() => parseImportFlags(["--target=prod"])).toThrow(
      ImportTargetError,
    );
  });
});

describe("resolveImportTarget", () => {
  test("refuses when IMPORT_DATABASE_URL is missing or blank", () => {
    expect(refusal(() => resolveImportTarget({}, false))).toContain(
      "IMPORT_DATABASE_URL",
    );
    expect(
      refusal(() => resolveImportTarget({ IMPORT_DATABASE_URL: "  " }, false)),
    ).toContain("IMPORT_DATABASE_URL");
  });

  test("never falls back to DATABASE_URL", () => {
    expect(() =>
      resolveImportTarget({ DATABASE_URL: url("x_test") }, false),
    ).toThrow(ImportTargetError);
  });

  test("refuses an invalid or non-Postgres URL without echoing it", () => {
    for (const value of [
      "not a url " + SECRET,
      `mysql://u:${SECRET}@h/db_test`,
    ]) {
      const message = refusal(() =>
        resolveImportTarget({ IMPORT_DATABASE_URL: value }, false),
      );
      expect(message).not.toContain(SECRET);
    }
  });

  test("accepts a _test database without --target=remote", () => {
    const target = resolveImportTarget(
      { IMPORT_DATABASE_URL: url("shop_test") },
      false,
    );
    expect(target.url).toBe(url("shop_test"));
  });

  test("refuses a database not ending in _test unless --target=remote", () => {
    const message = refusal(() =>
      resolveImportTarget({ IMPORT_DATABASE_URL: url("postgres") }, false),
    );
    expect(message).toContain("--target=remote");
    expect(message).not.toContain(SECRET);
    expect(
      resolveImportTarget({ IMPORT_DATABASE_URL: url("postgres") }, true).url,
    ).toBe(url("postgres"));
  });

  test("describes the target only by masked host and database name", () => {
    const target = resolveImportTarget(
      { IMPORT_DATABASE_URL: url("postgres") },
      true,
    );
    expect(target.description).toContain(
      maskIdentifier("db.internal-host.example"),
    );
    expect(target.description).toContain(maskIdentifier("postgres"));
    for (const secret of [
      SECRET,
      "importer",
      "db.internal-host.example",
      "5432",
      "postgresql://",
    ]) {
      expect(target.description).not.toContain(secret);
    }
  });

  test("maskIdentifier hides most of the value", () => {
    expect(maskIdentifier("abcdefghij")).toBe("ab***j");
    expect(maskIdentifier("abc")).toBe("****");
  });
});

describe("resolveImportAdminId", () => {
  test("requires a uuid", () => {
    expect(() => resolveImportAdminId({})).toThrow(ImportTargetError);
    expect(() =>
      resolveImportAdminId({ IMPORT_ADMIN_USER_ID: "nope" }),
    ).toThrow(ImportTargetError);
    const id = "44444444-4444-4444-8444-444444444444";
    expect(resolveImportAdminId({ IMPORT_ADMIN_USER_ID: id })).toBe(id);
  });
});
