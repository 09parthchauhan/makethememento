import { describe, expect, test } from "vitest";

import {
  buildOtpAuthUri,
  currentTotpStep,
  decodeBase32,
  decryptMfaSecret,
  encodeBase32,
  encryptMfaSecret,
  generateHotpCode,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  hashRecoveryCode,
  isLegacyMfaEnvelope,
  isValidMfaEncryptionKey,
  MfaCryptoError,
  normalizeRecoveryCode,
  verifyTotpCode,
} from "./totp";

// Deterministic synthetic 32-byte key (0x42 repeated), never a real secret.
const TEST_KEY = Buffer.alloc(32, 0x42).toString("base64");
const OTHER_KEY = Buffer.alloc(32, 0x99).toString("base64");

// RFC 4226 Appendix D & RFC 6238 Appendix B test seed: "12345678901234567890"
const RFC_SEED = Buffer.from("12345678901234567890", "ascii");
const RFC_SECRET_BASE32 = encodeBase32(RFC_SEED);

describe("Base32 encoding and decoding", () => {
  test("round-trips binary secrets", () => {
    expect(decodeBase32(RFC_SECRET_BASE32)).toEqual(RFC_SEED);
    expect(decodeBase32(` ${RFC_SECRET_BASE32.toLowerCase()}=== `)).toEqual(
      RFC_SEED,
    );
  });

  test("rejects empty or invalid Base32 characters", () => {
    expect(() => decodeBase32("")).toThrow(MfaCryptoError);
    expect(() => decodeBase32("INVALID0189")).toThrow(MfaCryptoError);
  });

  test("generates distinct 160-bit Base32 secrets", () => {
    const first = generateTotpSecret();
    const second = generateTotpSecret();
    expect(first).not.toBe(second);
    expect(decodeBase32(first)).toHaveLength(20);
  });
});

describe("RFC 4226 / RFC 6238 TOTP vectors and verification", () => {
  test.each([
    [0, "755224"],
    [1, "287082"],
    [2, "359152"],
    [3, "969429"],
    [4, "338314"],
    [5, "254676"],
    [6, "287922"],
    [7, "162583"],
    [8, "399871"],
    [9, "520489"],
  ])("HOTP counter %i matches RFC 4226 vector %s", (counter, expected) => {
    expect(generateHotpCode(RFC_SEED, counter)).toBe(expected);
  });

  // RFC 6238 Table 1 SHA1 vectors (truncated to 6 digits).
  test.each([
    [59, "287082"],
    [1_111_111_109, "081804"],
    [1_111_111_111, "050471"],
    [1_234_567_890, "005924"],
    [2_000_000_000, "279037"],
    [20_000_000_000, "353130"],
  ])("TOTP at unix time %is matches RFC 6238 SHA1 %s", (unixSec, expected) => {
    expect(generateTotpCode(RFC_SECRET_BASE32, unixSec * 1000)).toBe(expected);
  });

  test("accepts current code and ±1 step clock skew", () => {
    const nowMs = 1_700_000_000_000;
    const step = currentTotpStep(nowMs);
    const prevCode = generateTotpCode(RFC_SECRET_BASE32, nowMs - 30_000);
    const currCode = generateTotpCode(RFC_SECRET_BASE32, nowMs);
    const nextCode = generateTotpCode(RFC_SECRET_BASE32, nowMs + 30_000);

    expect(
      verifyTotpCode({
        secretBase32: RFC_SECRET_BASE32,
        code: prevCode,
        nowMs,
      }),
    ).toEqual({ valid: true, step: step - 1 });
    expect(
      verifyTotpCode({
        secretBase32: RFC_SECRET_BASE32,
        code: currCode,
        nowMs,
      }),
    ).toEqual({ valid: true, step });
    expect(
      verifyTotpCode({
        secretBase32: RFC_SECRET_BASE32,
        code: nextCode,
        nowMs,
      }),
    ).toEqual({ valid: true, step: step + 1 });
  });

  test("rejects codes outside the ±1 step window (expired and far future)", () => {
    const nowMs = 1_700_000_000_000;
    const expiredCode = generateTotpCode(RFC_SECRET_BASE32, nowMs - 60_000);
    const futureCode = generateTotpCode(RFC_SECRET_BASE32, nowMs + 60_000);
    expect(
      verifyTotpCode({
        secretBase32: RFC_SECRET_BASE32,
        code: expiredCode,
        nowMs,
      }),
    ).toEqual({ valid: false, reason: "invalid" });
    expect(
      verifyTotpCode({
        secretBase32: RFC_SECRET_BASE32,
        code: futureCode,
        nowMs,
      }),
    ).toEqual({ valid: false, reason: "invalid" });
  });

  test.each(["", "12345", "1234567", "abcdef", "12 345", "12345a"])(
    "rejects malformed code %j",
    (code) => {
      expect(verifyTotpCode({ secretBase32: RFC_SECRET_BASE32, code })).toEqual(
        { valid: false, reason: "malformed" },
      );
    },
  );

  test("rejects replayed or older time steps", () => {
    const nowMs = 1_700_000_000_000;
    const step = currentTotpStep(nowMs);
    const currCode = generateTotpCode(RFC_SECRET_BASE32, nowMs);
    const prevCode = generateTotpCode(RFC_SECRET_BASE32, nowMs - 30_000);

    expect(
      verifyTotpCode({
        secretBase32: RFC_SECRET_BASE32,
        code: currCode,
        nowMs,
        lastStep: step,
      }),
    ).toEqual({ valid: false, reason: "replayed" });

    expect(
      verifyTotpCode({
        secretBase32: RFC_SECRET_BASE32,
        code: prevCode,
        nowMs,
        lastStep: step,
      }),
    ).toEqual({ valid: false, reason: "replayed" });
  });

  test("builds standard otpauth:// URI", () => {
    const uri = buildOtpAuthUri({
      secretBase32: RFC_SECRET_BASE32,
      accountEmail: "admin@example.test",
    });
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    expect(uri).toContain(`secret=${RFC_SECRET_BASE32}`);
    expect(uri).toContain("algorithm=SHA1");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");
  });
});

describe("AES-256-GCM encryption key and envelope", () => {
  const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
  const ADMIN_B = "00000000-0000-4000-8000-0000000000b2";

  test("validates canonical 32-byte base64 keys only", () => {
    expect(isValidMfaEncryptionKey(TEST_KEY)).toBe(true);
    expect(isValidMfaEncryptionKey("")).toBe(false);
    expect(isValidMfaEncryptionKey(` ${TEST_KEY} `)).toBe(false);
    expect(
      isValidMfaEncryptionKey(Buffer.alloc(16, 0x42).toString("base64")),
    ).toBe(false);
    expect(isValidMfaEncryptionKey("not-base64!")).toBe(false);
  });

  test("encrypts as v2 with random IVs and AAD bound to adminUserId", () => {
    const secret = generateTotpSecret();
    const first = encryptMfaSecret(secret, TEST_KEY, ADMIN_A);
    const second = encryptMfaSecret(secret, TEST_KEY, ADMIN_A);
    expect(first).toMatch(/^v2:/);
    expect(first).not.toBe(second);
    expect(first).not.toContain(secret);
    expect(decryptMfaSecret(first, TEST_KEY, ADMIN_A)).toBe(secret);
    expect(decryptMfaSecret(second, TEST_KEY, ADMIN_A.toUpperCase())).toBe(
      secret,
    );
    // Cross-account ciphertext transplantation must fail authentication.
    expect(() => decryptMfaSecret(first, TEST_KEY, ADMIN_B)).toThrow(
      MfaCryptoError,
    );
  });

  test("POST-004: rejects legacy v1 by default and allows only when explicitly enabled; v2 cannot downgrade", async () => {
    const { createCipheriv, randomBytes } = await import("node:crypto");
    const secret = generateTotpSecret();
    const iv = randomBytes(12);
    const cipher = createCipheriv(
      "aes-256-gcm",
      Buffer.from(TEST_KEY, "base64"),
      iv,
    );
    const ct = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    const legacy = [
      "v1",
      iv.toString("base64"),
      tag.toString("base64"),
      ct.toString("base64"),
    ].join(":");

    expect(isLegacyMfaEnvelope(legacy)).toBe(true);
    // Default is fail-closed.
    expect(() => decryptMfaSecret(legacy, TEST_KEY, ADMIN_A)).toThrow(
      MfaCryptoError,
    );
    // Explicit server-only migration flag enables decrypt with full GCM check.
    expect(
      decryptMfaSecret(legacy, TEST_KEY, ADMIN_A, { allowLegacyV1: true }),
    ).toBe(secret);
    // Wrong key or tampered tag still fails on v1.
    expect(() =>
      decryptMfaSecret(legacy, OTHER_KEY, ADMIN_A, { allowLegacyV1: true }),
    ).toThrow(MfaCryptoError);

    // v2 ciphertext cannot be downgraded to v1 even when allowLegacyV1 is true.
    const v2 = encryptMfaSecret(secret, TEST_KEY, ADMIN_A);
    expect(isLegacyMfaEnvelope(v2)).toBe(false);
    const downgraded = `v1:${v2.slice(3)}`;
    expect(() =>
      decryptMfaSecret(downgraded, TEST_KEY, ADMIN_A, { allowLegacyV1: true }),
    ).toThrow(MfaCryptoError);
  });

  test("fails closed on wrong key, tampered ciphertext, non-canonical base64, or unknown version", () => {
    const secret = generateTotpSecret();
    const encrypted = encryptMfaSecret(secret, TEST_KEY, ADMIN_A);
    expect(() => decryptMfaSecret(encrypted, OTHER_KEY, ADMIN_A)).toThrow(
      MfaCryptoError,
    );
    const parts = encrypted.split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => decryptMfaSecret(parts.join(":"), TEST_KEY, ADMIN_A)).toThrow(
      MfaCryptoError,
    );
    expect(() =>
      decryptMfaSecret("v3:AAAA:BBBB:CCCC", TEST_KEY, ADMIN_A),
    ).toThrow(MfaCryptoError);
    const padded = encrypted.replace(parts[1] ?? "", ` ${parts[1] ?? ""} `);
    expect(() => decryptMfaSecret(padded, TEST_KEY, ADMIN_A)).toThrow(
      MfaCryptoError,
    );
  });
});

describe("Recovery codes", () => {
  test("generates distinct formatted codes and hashes deterministically with key", () => {
    const codes = generateRecoveryCodes(10);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    const first = codes[0];
    expect(first).toBeDefined();
    if (!first) throw new Error("expected generated recovery code");
    expect(first).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const h1 = hashRecoveryCode(first, TEST_KEY);
    const h2 = hashRecoveryCode(
      ` ${first.toLowerCase().replaceAll("-", " ")} `,
      TEST_KEY,
    );
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(hashRecoveryCode(first, OTHER_KEY)).not.toBe(h1);
  });

  test("rejects malformed recovery codes", () => {
    expect(normalizeRecoveryCode("short")).toBeNull();
    expect(normalizeRecoveryCode("0000-1111-OOOO-IIII")).toBeNull();
    expect(() => hashRecoveryCode("invalid", TEST_KEY)).toThrow(MfaCryptoError);
  });
});
