import type * as FsModule from "node:fs";

import { afterEach, describe, expect, test, vi } from "vitest";

import {
  requireTestDatabaseUrl,
  validateTestDatabaseUrl,
} from "../integration/database-url";

// A planted .env.local value: the old fallback returned it, so the
// "never falls back" test fails if the fallback ever comes back.
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof FsModule>();
  const planted = "TEST_DATABASE_URL=postgresql://u@127.0.0.1/planted_test\n";
  const isEnvLocal = (path: unknown) => String(path).endsWith(".env.local");
  return {
    ...actual,
    existsSync: (path: Parameters<typeof actual.existsSync>[0]) =>
      isEnvLocal(path) || actual.existsSync(path),
    readFileSync: ((path: unknown, ...rest: unknown[]) =>
      isEnvLocal(path)
        ? planted
        : (actual.readFileSync as (...args: unknown[]) => unknown)(
            path,
            ...rest,
          )) as typeof actual.readFileSync,
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("validateTestDatabaseUrl", () => {
  test.each([
    "postgresql://tester@127.0.0.1:5432/makethememento_test",
    "postgres://tester@localhost/makethememento_test",
    "postgresql://tester@LOCALHOST:5432/makethememento_test",
  ])(
    "accepts a local postgres database whose name ends in _test (%s)",
    (url) => {
      expect(validateTestDatabaseUrl(url, { ci: false })).toBe(url);
    },
  );

  test.each([
    ["a missing value", undefined],
    ["an empty value", "  "],
    ["a non-URL value", "makethememento_test"],
    ["a non-postgres URL", "https://example.test/makethememento_test"],
    ["a development database", "postgresql://u@127.0.0.1/makethememento"],
    ["a name that only contains _test", "postgresql://u@127.0.0.1/a_test_b"],
  ])("rejects %s without echoing it", (_label, value) => {
    expect(() => validateTestDatabaseUrl(value, { ci: false })).toThrow();
    try {
      validateTestDatabaseUrl(value, { ci: false });
    } catch (error) {
      if (value?.trim()) {
        expect(String(error)).not.toContain(value.trim());
      }
    }
  });

  // Integration setup runs CREATE ROLE ... BYPASSRLS, so a _test name on a
  // remote server is never enough.
  test.each([
    [
      "a Supabase pooler",
      "postgresql://u:secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres_test",
    ],
    [
      "a Supabase direct host",
      "postgresql://u:secret@db.abcdefghijkl.supabase.co:5432/app_test",
    ],
    ["a public IP", "postgresql://u:secret@203.0.113.10:5432/app_test"],
    ["a private-network IP", "postgresql://u:secret@10.0.0.5/app_test"],
    [
      "a lookalike local name",
      "postgresql://u:secret@localhost.attacker.example/app_test",
    ],
    ["an IPv4 alias of loopback", "postgresql://u:secret@127.0.0.2/app_test"],
    ["no host (socket or PGHOST)", "postgresql:///app_test"],
    [
      "a multi-host list",
      "postgresql://u:secret@localhost,db.example.com/app_test",
    ],
    [
      "a host query override",
      "postgresql://u:secret@localhost/app_test?host=db.example.com",
    ],
    [
      "a hostaddr query override",
      "postgresql://u:secret@localhost/app_test?hostaddr=203.0.113.10",
    ],
    [
      "the CI service host outside CI",
      "postgresql://u:secret@postgres:5432/app_test",
    ],
  ])("refuses %s even with a _test name, without echoing it", (_label, url) => {
    let thrown: unknown;
    try {
      validateTestDatabaseUrl(url, { ci: false });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(String(thrown)).toMatch(/host/i);
    expect(String(thrown)).not.toContain("secret");
    const parsed = new URL(url);
    const leakable = [parsed.hostname, ...parsed.searchParams.values()].filter(
      (part) => part && !["localhost", "127.0.0.1", "postgres"].includes(part),
    );
    for (const part of leakable) {
      expect(String(thrown)).not.toContain(part);
    }
  });

  test("refuses remote hosts in CI too", () => {
    expect(() =>
      validateTestDatabaseUrl("postgresql://u@db.example.com/app_test", {
        ci: true,
      }),
    ).toThrow(/host/i);
  });

  test("accepts the CI service host only when CI=true", () => {
    const url =
      "postgresql://postgres:postgres@postgres:5432/makethememento_test";
    expect(validateTestDatabaseUrl(url, { ci: true })).toBe(url);
    expect(() => validateTestDatabaseUrl(url, { ci: false })).toThrow(/host/i);
  });
});

describe("requireTestDatabaseUrl", () => {
  test("reads TEST_DATABASE_URL from the environment", () => {
    const url = "postgresql://tester@127.0.0.1:5432/makethememento_test";
    vi.stubEnv("TEST_DATABASE_URL", url);
    expect(requireTestDatabaseUrl()).toBe(url);
  });

  test("never falls back to .env.local when TEST_DATABASE_URL is unset", () => {
    vi.stubEnv("TEST_DATABASE_URL", "");
    // Even if a developer's .env.local holds a TEST_DATABASE_URL, the helper
    // must refuse rather than read it.
    expect(() => requireTestDatabaseUrl()).toThrow(
      "TEST_DATABASE_URL is not set",
    );
  });

  test("uses CI=true from the environment to allow the CI service host", () => {
    const url =
      "postgresql://postgres:postgres@postgres:5432/makethememento_test";
    vi.stubEnv("TEST_DATABASE_URL", url);
    vi.stubEnv("CI", "true");
    expect(requireTestDatabaseUrl()).toBe(url);
    vi.stubEnv("CI", "");
    expect(() => requireTestDatabaseUrl()).toThrow(/host/i);
  });

  test.each([
    ["IPv6 loopback", "postgresql://u@[::1]:5432/app_test"],
    [
      "localhost with a trailing dot",
      "postgresql://u@localhost.:5432/app_test",
    ],
    [
      "userinfo that looks like localhost",
      "postgresql://localhost@evil.example/x_test",
    ],
  ])("refuses a hostile TEST_DATABASE_URL: %s", (_label, url) => {
    vi.stubEnv("TEST_DATABASE_URL", url);
    for (const ci of ["", "true"]) {
      vi.stubEnv("CI", ci);
      expect(() => requireTestDatabaseUrl()).toThrow(/host/i);
    }
  });

  test("refuses a remote TEST_DATABASE_URL", () => {
    vi.stubEnv(
      "TEST_DATABASE_URL",
      "postgresql://u:secret@db.example.com:5432/app_test",
    );
    vi.stubEnv("CI", "");
    expect(() => requireTestDatabaseUrl()).toThrow(/host/i);
  });
});
