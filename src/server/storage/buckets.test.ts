import { describe, expect, test } from "vitest";

import { designFileKey } from "./buckets";

const id = "11111111-1111-4111-8111-111111111111";

describe("designFileKey", () => {
  test.each(["original", "preview", "print"] as const)(
    "builds the exact %s key",
    (kind) => {
      expect(designFileKey(id, kind)).toBe(`designs/${id}/${kind}`);
    },
  );

  test.each([
    "",
    "not-a-uuid",
    "11111111111141118111111111111111",
    "../other",
    `${id}/../../other`,
    `%2e%2e%2f${id}`,
    `..\\${id}`,
    `${id}?token=secret`,
    `${id}\0`,
  ])("refuses invalid or traversal design id %j", (value) => {
    expect(() => designFileKey(value, "original")).toThrow(
      "Invalid design file reference.",
    );
    try {
      designFileKey(value, "original");
    } catch (error) {
      expect(String(error)).not.toContain(value || "not-a-uuid");
    }
  });

  test("validates kind at runtime", () => {
    expect(() => designFileKey(id, "../original" as "original")).toThrow(
      "Invalid design file reference.",
    );
  });
});
