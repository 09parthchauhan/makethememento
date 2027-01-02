import { createCipheriv, randomBytes, scryptSync } from "node:crypto";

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
  isValidMfaEncryptionKey,
  MfaCryptoError,
  mfaKeyId,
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

  test("encrypts as v3 with the current key id, random IVs and AAD bound to adminUserId", () => {
    const secret = generateTotpSecret();
    const first = encryptMfaSecret(secret, TEST_KEY, ADMIN_A);
    const second = encryptMfaSecret(secret, TEST_KEY, ADMIN_A);
    expect(mfaKeyId(TEST_KEY)).toMatch(/^[0-9a-f]{16}$/);
    expect(first.startsWith(`v3:${mfaKeyId(TEST_KEY)}:`)).toBe(true);
    expect(first.split(":")).toHaveLength(5);
    expect(first).not.toBe(second);
    expect(first).not.toContain(secret);
    expect(decryptMfaSecret(first, { current: TEST_KEY }, ADMIN_A)).toEqual({
      secretBase32: secret,
      needsReencrypt: false,
    });
    expect(
      decryptMfaSecret(second, { current: TEST_KEY }, ADMIN_A.toUpperCase())
        .secretBase32,
    ).toBe(secret);
    // Cross-account ciphertext transplantation must fail authentication.
    expect(() =>
      decryptMfaSecret(first, { current: TEST_KEY }, ADMIN_B),
    ).toThrow(MfaCryptoError);
  });

  test("key ids differ per key and reveal nothing usable as the key", () => {
    expect(mfaKeyId(TEST_KEY)).not.toBe(mfaKeyId(OTHER_KEY));
    expect(mfaKeyId(TEST_KEY)).toBe(mfaKeyId(TEST_KEY));
    expect(TEST_KEY).not.toContain(mfaKeyId(TEST_KEY));
    expect(() => mfaKeyId("not-a-key")).toThrow(MfaCryptoError);
  });

  test("decrypts envelopes from the previous key only when it is configured, and flags them for re-encryption", () => {
    const secret = generateTotpSecret();
    const old = encryptMfaSecret(secret, OTHER_KEY, ADMIN_A);
    expect(() => decryptMfaSecret(old, { current: TEST_KEY }, ADMIN_A)).toThrow(
      MfaCryptoError,
    );
    expect(
      decryptMfaSecret(
        old,
        { current: TEST_KEY, previous: OTHER_KEY },
        ADMIN_A,
      ),
    ).toEqual({ secretBase32: secret, needsReencrypt: true });
    // Current-key envelopes never ask for re-encryption, even mid-rotation.
    const fresh = encryptMfaSecret(secret, TEST_KEY, ADMIN_A);
    expect(
      decryptMfaSecret(
        fresh,
        { current: TEST_KEY, previous: OTHER_KEY },
        ADMIN_A,
      ),
    ).toEqual({ secretBase32: secret, needsReencrypt: false });
  });

  test("the key id is authenticated: relabelling an envelope with another key id fails", () => {
    const secret = generateTotpSecret();
    const old = encryptMfaSecret(secret, OTHER_KEY, ADMIN_A);
    const parts = old.split(":");
    parts[1] = mfaKeyId(TEST_KEY);
    expect(() =>
      decryptMfaSecret(
        parts.join(":"),
        { current: TEST_KEY, previous: OTHER_KEY },
        ADMIN_A,
      ),
    ).toThrow(MfaCryptoError);
  });

  test("rejects the retired v1 and v2 envelope formats", () => {
    const secret = generateTotpSecret();
    const key = Buffer.from(TEST_KEY, "base64");
    for (const [version, aad] of [
      ["v1", null],
      ["v2", `mm:mfa-totp:v2:${ADMIN_A}`],
    ] as const) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      if (aad) cipher.setAAD(Buffer.from(aad, "utf8"));
      const ct = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
      const envelope = [
        version,
        iv.toString("base64"),
        cipher.getAuthTag().toString("base64"),
        ct.toString("base64"),
      ].join(":");
      expect(() =>
        decryptMfaSecret(envelope, { current: TEST_KEY }, ADMIN_A),
      ).toThrow(MfaCryptoError);
    }
  });

  test("fails closed on wrong key, tampered ciphertext, non-canonical base64, or unknown version", () => {
    const secret = generateTotpSecret();
    const encrypted = encryptMfaSecret(secret, TEST_KEY, ADMIN_A);
    expect(() =>
      decryptMfaSecret(encrypted, { current: OTHER_KEY }, ADMIN_A),
    ).toThrow(MfaCryptoError);
    const parts = encrypted.split(":");
    const tampered = [...parts];
    tampered[4] = Buffer.from("tampered").toString("base64");
    expect(() =>
      decryptMfaSecret(tampered.join(":"), { current: TEST_KEY }, ADMIN_A),
    ).toThrow(MfaCryptoError);
    expect(() =>
      decryptMfaSecret(
        `v4:${parts.slice(1).join(":")}`,
        { current: TEST_KEY },
        ADMIN_A,
      ),
    ).toThrow(MfaCryptoError);
    const padded = [...parts];
    padded[2] = ` ${parts[2] ?? ""} `;
    expect(() =>
      decryptMfaSecret(padded.join(":"), { current: TEST_KEY }, ADMIN_A),
    ).toThrow(MfaCryptoError);
  });
});

describe("MFA keyring with an empty previous key", () => {
  const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";

  test("an empty previous key is ignored instead of throwing", () => {
    const envelope = encryptMfaSecret(generateTotpSecret(), TEST_KEY, ADMIN_A);
    expect(
      decryptMfaSecret(envelope, { current: TEST_KEY, previous: "" }, ADMIN_A)
        .needsReencrypt,
    ).toBe(false);
    const foreign = encryptMfaSecret(generateTotpSecret(), OTHER_KEY, ADMIN_A);
    expect(() =>
      decryptMfaSecret(foreign, { current: TEST_KEY, previous: "" }, ADMIN_A),
    ).toThrow("Could not decrypt MFA secret.");
  });
});

describe("Recovery codes", () => {
  const ADMIN_A = "00000000-0000-4000-8000-0000000000a1";
  const ADMIN_B = "00000000-0000-4000-8000-0000000000b2";

  test("generates distinct formatted codes", () => {
    const codes = generateRecoveryCodes(10);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    }
  });

  test("hashes with scrypt salted per admin and no encryption key, so key rotation cannot invalidate codes", async () => {
    const [first] = generateRecoveryCodes(1);
    if (!first) throw new Error("expected generated recovery code");
    const h1 = await hashRecoveryCode(first, ADMIN_A);
    const h2 = await hashRecoveryCode(
      ` ${first.toLowerCase().replaceAll("-", " ")} `,
      ADMIN_A.toUpperCase(),
    );
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    // Independent reference: the documented scrypt parameters and salt.
    const reference = scryptSync(
      first.replaceAll("-", ""),
      `mm:mfa-recovery:v2:${ADMIN_A}`,
      32,
      { N: 16384, r: 8, p: 1 },
    ).toString("hex");
    expect(h1).toBe(reference);
    // The same code for another admin hashes differently.
    expect(await hashRecoveryCode(first, ADMIN_B)).not.toBe(h1);
  });

  test("rejects malformed recovery codes", async () => {
    expect(normalizeRecoveryCode("short")).toBeNull();
    expect(normalizeRecoveryCode("0000-1111-OOOO-IIII")).toBeNull();
    await expect(hashRecoveryCode("invalid", ADMIN_A)).rejects.toThrow(
      MfaCryptoError,
    );
  });
});
