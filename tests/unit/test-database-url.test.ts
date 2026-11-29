import { describe, expect, test } from "vitest";

import { validateTestDatabaseUrl } from "../integration/database-url";

describe("validateTestDatabaseUrl", () => {
  test("accepts a postgres database whose name ends in _test", () => {
    const url = "postgresql://tester@127.0.0.1:5432/makethememento_test";
    expect(validateTestDatabaseUrl(url)).toBe(url);
  });

  test.each([
    ["a missing value", undefined],
    ["an empty value", "  "],
    ["a non-URL value", "makethememento_test"],
    ["a non-postgres URL", "https://example.test/makethememento_test"],
    ["a development database", "postgresql://u@127.0.0.1/makethememento"],
    ["a name that only contains _test", "postgresql://u@127.0.0.1/a_test_b"],
  ])("rejects %s without echoing it", (_label, value) => {
    expect(() => validateTestDatabaseUrl(value)).toThrow();
    try {
      validateTestDatabaseUrl(value);
    } catch (error) {
      if (value?.trim()) {
        expect(String(error)).not.toContain(value.trim());
      }
    }
  });
});
