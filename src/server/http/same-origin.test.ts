import { describe, expect, test } from "vitest";

import { isSameOrigin } from "./same-origin";

const APP_URL = "https://store.invalid";

function requestWith(origin?: string): Request {
  return new Request("https://store.invalid/api/admin/categories", {
    method: "PATCH",
    headers: origin === undefined ? {} : { origin },
  });
}

describe("isSameOrigin", () => {
  test("accepts the exact origin of APP_URL", () => {
    expect(isSameOrigin(requestWith("https://store.invalid"), APP_URL)).toBe(
      true,
    );
  });

  test("still matches when APP_URL has a trailing slash or a path", () => {
    expect(
      isSameOrigin(requestWith("https://store.invalid"), `${APP_URL}/`),
    ).toBe(true);
    expect(
      isSameOrigin(requestWith("https://store.invalid"), `${APP_URL}/shop/x`),
    ).toBe(true);
  });

  test.each([
    ["a different scheme", "http://store.invalid"],
    ["a different host", "https://evil.invalid"],
    ["a different port", "https://store.invalid:8443"],
    ["a look-alike subdomain", "https://store.invalid.evil.invalid"],
    ["the string null", "null"],
    ["garbage", "not a url"],
    ["an empty value", ""],
  ])("refuses %s", (_label, origin) => {
    expect(isSameOrigin(requestWith(origin), APP_URL)).toBe(false);
  });

  test("refuses a missing Origin header", () => {
    expect(isSameOrigin(requestWith(), APP_URL)).toBe(false);
  });

  test("refuses everything when APP_URL itself is malformed", () => {
    expect(isSameOrigin(requestWith("https://store.invalid"), "nonsense")).toBe(
      false,
    );
  });
});
