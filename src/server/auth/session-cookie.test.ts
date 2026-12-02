import { describe, expect, test } from "vitest";

// Auth.js's own cookie reader. It is not a public export, so it is loaded by
// path; the version is pinned. Parity with it is what these tests prove.
import { SessionStore } from "../../../node_modules/next-auth/core/lib/cookie";

import { readSessionToken, type RequestCookie } from "./session-cookie";
import { generateToken } from "./tokens";

const NAME = "__Secure-next-auth.session-token";
const TOKEN = generateToken();

/** What Auth.js's App Router handler builds from the request's cookies. */
function frameworkValue(cookies: RequestCookie[]): string {
  const store = new SessionStore(
    { name: NAME, options: { secure: true } },
    {
      cookies: Object.fromEntries(cookies.map((c) => [c.name, c.value])),
      headers: {},
    },
    console as never,
  );
  return store.value;
}

const jars: [string, RequestCookie[]][] = [
  ["no cookies", []],
  ["only unrelated cookies", [{ name: "theme", value: "dark" }]],
  ["the plain cookie", [{ name: NAME, value: TOKEN }]],
  ["only a .0 chunk", [{ name: `${NAME}.0`, value: TOKEN }]],
  [
    "two chunks in order",
    [
      { name: `${NAME}.0`, value: TOKEN.slice(0, 20) },
      { name: `${NAME}.1`, value: TOKEN.slice(20) },
    ],
  ],
  [
    "two chunks out of order",
    [
      { name: `${NAME}.1`, value: TOKEN.slice(20) },
      { name: `${NAME}.0`, value: TOKEN.slice(0, 20) },
    ],
  ],
  [
    "the plain cookie plus a chunk",
    [
      { name: NAME, value: TOKEN },
      { name: `${NAME}.0`, value: "extra" },
    ],
  ],
  [
    "a cookie that only shares the prefix",
    [{ name: `${NAME}x`, value: TOKEN }],
  ],
  ["a non-numeric suffix", [{ name: `${NAME}.abc`, value: TOKEN }]],
  [
    "a repeated name",
    [
      { name: NAME, value: "first" },
      { name: NAME, value: TOKEN },
    ],
  ],
  [
    "other cookies with and without the prefix",
    [
      { name: "next-auth.session-token", value: "insecure-name" },
      { name: `${NAME}.0`, value: TOKEN },
      { name: "theme", value: "dark" },
    ],
  ],
  ["an empty cookie value", [{ name: NAME, value: "" }]],
  [
    "hex-looking and negative suffixes",
    [
      { name: `${NAME}.0x1`, value: "b" },
      { name: `${NAME}.-1`, value: "a" },
      { name: `${NAME}.2`, value: "c" },
    ],
  ],
  [
    "many chunks beyond a single digit",
    Array.from({ length: 12 }, (_, i) => ({
      name: `${NAME}.${11 - i}`,
      value: String.fromCharCode(97 + (11 - i)),
    })),
  ],
];

describe("readSessionToken", () => {
  test.each(jars)(
    "reads the same token Auth.js would use for %s",
    (_label, cookies) => {
      const expected = frameworkValue(cookies);
      expect(readSessionToken(cookies, NAME)).toBe(
        expected === "" ? undefined : expected,
      );
    },
  );

  test("reads the plain cookie name for a site that is not secure", () => {
    const plain = "next-auth.session-token";
    expect(readSessionToken([{ name: plain, value: TOKEN }], plain)).toBe(
      TOKEN,
    );
  });

  test("a token arriving only as a .0 chunk is the token Auth.js would use", () => {
    expect(readSessionToken([{ name: `${NAME}.0`, value: TOKEN }], NAME)).toBe(
      TOKEN,
    );
  });
});
