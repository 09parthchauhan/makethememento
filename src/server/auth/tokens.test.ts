import { describe, expect, test } from "vitest";

import { generateToken, hashToken, isGeneratedToken } from "./tokens";

describe("generateToken", () => {
  test("returns 32 random bytes as unpadded base64url", () => {
    const token = generateToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
  });

  test("returns a different value on every call", () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateToken()));
    expect(tokens.size).toBe(50);
  });
});

describe("isGeneratedToken", () => {
  test("accepts a generated token", () => {
    expect(isGeneratedToken(generateToken())).toBe(true);
  });

  test.each([
    "",
    "short",
    "a".repeat(42),
    "a".repeat(44),
    "a".repeat(42) + "=",
    "a".repeat(42) + "+",
    "a".repeat(42) + "/",
  ])("rejects %j", (value) => {
    expect(isGeneratedToken(value)).toBe(false);
  });
});

describe("hashToken", () => {
  test("returns the lowercase SHA-256 hex digest", () => {
    expect(hashToken("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  test("never returns the token itself", () => {
    const token = generateToken();
    expect(hashToken(token)).not.toContain(token);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });
});
