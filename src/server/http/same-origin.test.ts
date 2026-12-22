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
    ["a different case", "HTTPS://STORE.INVALID"],
    ["an upper-case host", "https://Store.invalid"],
    ["a trailing slash", "https://store.invalid/"],
    ["an explicit default port", "https://store.invalid:443"],
    ["userinfo", "https://user:pw@store.invalid"],
    ["a path", "https://store.invalid/shop"],
  ])("refuses %s", (_label, origin) => {
    expect(isSameOrigin(requestWith(origin), APP_URL)).toBe(false);
  });

  test("refuses a missing Origin header", () => {
    expect(isSameOrigin(requestWith(), APP_URL)).toBe(false);
  });

  test("compares against the origin of an APP_URL with an explicit default port", () => {
    const appUrl = "https://store.invalid:443/shop";
    expect(isSameOrigin(requestWith("https://store.invalid"), appUrl)).toBe(
      true,
    );
    expect(isSameOrigin(requestWith("https://store.invalid:443"), appUrl)).toBe(
      false,
    );
  });

  test("refuses the string null even when APP_URL has an opaque origin", () => {
    expect(isSameOrigin(requestWith("null"), "data:text/plain,x")).toBe(false);
  });

  test("refuses everything when APP_URL itself is malformed", () => {
    expect(isSameOrigin(requestWith("https://store.invalid"), "nonsense")).toBe(
      false,
    );
  });
});
