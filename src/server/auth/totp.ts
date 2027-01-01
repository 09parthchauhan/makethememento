import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";
import { promisify } from "node:util";

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_DEFAULT_WINDOW = 1;
export const PENDING_ENROLLMENT_TTL_MS = 15 * 60 * 1000;
export const RECOVERY_CODE_COUNT = 10;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const ENVELOPE_VERSION = "v3";
const IV_BYTES = 12;
const KEY_BYTES = 32;
const SECRET_BYTES = 20;
const AUTH_TAG_BYTES = 16;
const KEY_ID_HEX = 16;
const OTP_PATTERN = /^\d{6}$/;
const CANONICAL_KEY_BASE64 = /^[A-Za-z0-9+/]{43}=$/;
const STRICT_BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const KEY_ID_PATTERN = /^[0-9a-f]{16}$/;
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars (no 0/O/1/I)
const RECOVERY_CODE_LENGTH = 16; // 4 groups of 4 chars (80 bits entropy)
const RECOVERY_SCRYPT: ScryptOptions = { N: 16384, r: 8, p: 1 };
const RECOVERY_KEY_BYTES = 32;

const scryptAsync = promisify(scryptCallback) as (
  password: string,
  salt: string,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>;

/**
 * Thrown for invalid encryption keys or corrupted encrypted MFA payloads.
 * Messages never include keys, ciphertexts, plaintexts, or OTP values.
 */
export class MfaCryptoError extends Error {
  constructor(message = "MFA cryptographic operation failed.") {
    super(message);
    this.name = "MfaCryptoError";
  }
}

/** Validates canonical base64 encoding for a 32-byte AES-256-GCM key. */
export function isValidMfaEncryptionKey(value: string): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed !== value || !CANONICAL_KEY_BASE64.test(trimmed)) return false;
  const decoded = Buffer.from(trimmed, "base64");
  return decoded.length === KEY_BYTES && decoded.toString("base64") === trimmed;
}

export function parseMfaEncryptionKey(keyBase64: string): Buffer {
  if (!isValidMfaEncryptionKey(keyBase64)) {
    throw new MfaCryptoError("Invalid MFA encryption key.");
  }
  return Buffer.from(keyBase64, "base64");
}

/**
 * A stable, non-secret identifier for an encryption key, stored inside every
 * envelope so rotation can tell which key wrote it. It is a truncated hash of
 * the key and never reveals key material.
 */
export function mfaKeyId(keyBase64: string): string {
  const key = parseMfaEncryptionKey(keyBase64);
  return createHash("sha256").update(key).digest("hex").slice(0, KEY_ID_HEX);
}

function decodeCanonicalBase64(input: string): Buffer {
  if (input.length === 0 || !STRICT_BASE64.test(input)) {
    throw new MfaCryptoError("Invalid encrypted MFA secret.");
  }
  const decoded = Buffer.from(input, "base64");
  if (decoded.toString("base64") !== input) {
    throw new MfaCryptoError("Invalid encrypted MFA secret.");
  }
  return decoded;
}

function buildSecretAad(adminUserId: string, keyId: string): Buffer {
  if (typeof adminUserId !== "string" || adminUserId.trim().length === 0) {
    throw new MfaCryptoError("Invalid MFA encryption context.");
  }
  if (!KEY_ID_PATTERN.test(keyId)) {
    throw new MfaCryptoError("Invalid MFA encryption context.");
  }
  return Buffer.from(
    `mm:mfa-totp:${ENVELOPE_VERSION}:${keyId}:${adminUserId.trim().toLowerCase()}`,
    "utf8",
  );
}

/** Encodes raw bytes as unpadded uppercase RFC 4648 Base32. */
export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/** Decodes RFC 4648 Base32 (ignoring optional padding and spaces). */
export function decodeBase32(input: string): Buffer {
  const cleaned = input
    .replace(/[\s-]+/g, "")
    .replace(/=+$/g, "")
    .toUpperCase();
  if (cleaned.length === 0) {
    throw new MfaCryptoError("Invalid TOTP secret.");
  }
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) {
      throw new MfaCryptoError("Invalid TOTP secret.");
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Generates a 160-bit cryptographically random TOTP secret in Base32. */
export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(SECRET_BYTES));
}

export function currentTotpStep(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / (TOTP_PERIOD_SECONDS * 1000));
}

/** Computes a 6-digit RFC 4226 HOTP code for the given counter using HMAC-SHA1. */
export function generateHotpCode(
  secretBytes: Uint8Array,
  counter: number,
): string {
  if (!Number.isSafeInteger(counter) || counter < 0) {
    throw new MfaCryptoError("Invalid TOTP counter.");
  }
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secretBytes).update(counterBuf).digest();
  const lastByte = digest[digest.length - 1];
  if (lastByte === undefined) {
    throw new MfaCryptoError("Invalid HMAC digest.");
  }
  const offset = lastByte & 0x0f;
  const b0 = digest[offset];
  const b1 = digest[offset + 1];
  const b2 = digest[offset + 2];
  const b3 = digest[offset + 3];
  if (
    b0 === undefined ||
    b1 === undefined ||
    b2 === undefined ||
    b3 === undefined
  ) {
    throw new MfaCryptoError("Invalid HMAC digest.");
  }
  const binary =
    ((b0 & 0x7f) << 24) |
    ((b1 & 0xff) << 16) |
    ((b2 & 0xff) << 8) |
    (b3 & 0xff);
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

/** Generates the current 6-digit RFC 6238 TOTP code for a Base32 secret. */
export function generateTotpCode(
  secretBase32: string,
  nowMs: number = Date.now(),
): string {
  return generateHotpCode(decodeBase32(secretBase32), currentTotpStep(nowMs));
}

export type TotpVerifyResult =
  | { valid: true; step: number }
  | { valid: false; reason: "malformed" | "invalid" | "replayed" };

/**
 * Verifies a 6-digit RFC 6238 TOTP code within ±window steps using
 * constant-time comparison across the entire tolerance window, and rejects
 * any time step <= lastStep for replay prevention.
 */
export function verifyTotpCode({
  secretBase32,
  code,
  nowMs = Date.now(),
  lastStep = null,
  window = TOTP_DEFAULT_WINDOW,
}: {
  secretBase32: string;
  code: string;
  nowMs?: number;
  lastStep?: number | null;
  window?: number;
}): TotpVerifyResult {
  if (typeof code !== "string" || !OTP_PATTERN.test(code)) {
    return { valid: false, reason: "malformed" };
  }
  const secretBytes = decodeBase32(secretBase32);
  const center = currentTotpStep(nowMs);
  const candidate = Buffer.from(code, "utf8");

  let matchedStep: number | null = null;
  for (let delta = -window; delta <= window; delta++) {
    const step = center + delta;
    if (step < 0) continue;
    const expected = Buffer.from(generateHotpCode(secretBytes, step), "utf8");
    const matches =
      expected.length === candidate.length &&
      timingSafeEqual(expected, candidate);
    if (matches && (matchedStep === null || step > matchedStep)) {
      matchedStep = step;
    }
  }

  if (matchedStep === null) {
    return { valid: false, reason: "invalid" };
  }
  if (lastStep !== null && matchedStep <= lastStep) {
    return { valid: false, reason: "replayed" };
  }
  return { valid: true, step: matchedStep };
}

/** Builds a standard otpauth:// URI for authenticator apps. */
export function buildOtpAuthUri({
  secretBase32,
  accountEmail,
  issuer = "Make the Memento",
}: {
  secretBase32: string;
  accountEmail: string;
  issuer?: string;
}): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountEmail)}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/**
 * Encrypts a TOTP secret using AES-256-GCM as a v3 envelope:
 * `v3:<keyId>:<iv>:<tag>:<ciphertext>`. The key id records which key
 * encrypted the payload (so rotation can pick the decrypt key), and the AAD
 * binds the envelope to the version, key id, and lowercased adminUserId.
 */
export function encryptMfaSecret(
  plaintextSecret: string,
  keyBase64: string,
  adminUserId: string,
): string {
  if (!plaintextSecret || typeof plaintextSecret !== "string") {
    throw new MfaCryptoError("Invalid TOTP secret.");
  }
  const key = parseMfaEncryptionKey(keyBase64);
  const keyId = mfaKeyId(keyBase64);
  const aad = buildSecretAad(adminUserId, keyId);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([
    cipher.update(plaintextSecret, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return [
    ENVELOPE_VERSION,
    keyId,
    iv.toString("base64"),
    authTag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

/** The current and (during a rotation) the previous MFA encryption keys. */
export type MfaKeyring = { current: string; previous?: string | null };

export type DecryptedMfaSecret = {
  secretBase32: string;
  /**
   * True when the envelope was opened with the previous key: the caller
   * should rewrite it under the current key after a successful verification.
   */
  needsReencrypt: boolean;
};

/**
 * Decrypts a v3 AES-256-GCM encrypted TOTP secret. The envelope's key id
 * selects the key: the current key, or the previous key when it is still
 * configured for a rotation (the result is then flagged for re-encryption).
 * Envelopes from unknown keys, or the retired v1/v2 formats, fail closed.
 * The AAD binds the version, key id, and adminUserId, so cross-account
 * transplantation and key-id relabelling both fail authentication.
 */
export function decryptMfaSecret(
  envelope: string,
  keyring: MfaKeyring,
  adminUserId: string,
): DecryptedMfaSecret {
  if (typeof envelope !== "string") {
    throw new MfaCryptoError("Invalid encrypted MFA secret.");
  }
  const parts = envelope.split(":");
  if (parts.length !== 5) {
    throw new MfaCryptoError("Invalid encrypted MFA secret.");
  }
  const [version, keyId, ivB64, tagB64, ctB64] = parts;
  if (
    version !== ENVELOPE_VERSION ||
    !keyId ||
    !KEY_ID_PATTERN.test(keyId) ||
    !ivB64 ||
    !tagB64 ||
    !ctB64
  ) {
    throw new MfaCryptoError("Invalid encrypted MFA secret.");
  }
  let keyBase64: string;
  let needsReencrypt = false;
  if (keyId === mfaKeyId(keyring.current)) {
    keyBase64 = keyring.current;
  } else if (
    typeof keyring.previous === "string" &&
    keyring.previous !== "" &&
    keyId === mfaKeyId(keyring.previous)
  ) {
    keyBase64 = keyring.previous;
    needsReencrypt = true;
  } else {
    throw new MfaCryptoError("Could not decrypt MFA secret.");
  }
  const key = parseMfaEncryptionKey(keyBase64);
  try {
    const iv = decodeCanonicalBase64(ivB64);
    const tag = decodeCanonicalBase64(tagB64);
    const ct = decodeCanonicalBase64(ctB64);
    if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
      throw new MfaCryptoError("Invalid encrypted MFA secret.");
    }
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(buildSecretAad(adminUserId, keyId));
    decipher.setAuthTag(tag);
    return {
      secretBase32: Buffer.concat([
        decipher.update(ct),
        decipher.final(),
      ]).toString("utf8"),
      needsReencrypt,
    };
  } catch {
    throw new MfaCryptoError("Could not decrypt MFA secret.");
  }
}

/** Generates single-use human-readable recovery codes (80 bits entropy each). */
export function generateRecoveryCodes(
  count: number = RECOVERY_CODE_COUNT,
): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(RECOVERY_CODE_LENGTH);
    let raw = "";
    for (const byte of bytes) {
      raw += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
    }
    codes.push(raw.match(/.{4}/g)?.join("-") ?? raw);
  }
  return codes;
}

/** Normalizes a recovery code by removing whitespace/hyphens and uppercasing. */
export function normalizeRecoveryCode(code: string): string | null {
  if (typeof code !== "string") return null;
  const cleaned = code.replace(/[\s-]+/g, "").toUpperCase();
  if (cleaned.length !== RECOVERY_CODE_LENGTH) return null;
  for (const char of cleaned) {
    if (!RECOVERY_ALPHABET.includes(char)) return null;
  }
  return cleaned;
}

/**
 * Hashes a recovery code with scrypt, salted per admin user. Deliberately NOT
 * keyed by TWO_FACTOR_ENCRYPTION_KEY: rotating that key must never invalidate
 * stored recovery codes, and a slow salted hash keeps offline guessing
 * expensive without coupling recovery codes to the encryption keyring.
 */
export async function hashRecoveryCode(
  code: string,
  adminUserId: string,
): Promise<string> {
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) {
    throw new MfaCryptoError("Malformed recovery code.");
  }
  if (typeof adminUserId !== "string" || adminUserId.trim().length === 0) {
    throw new MfaCryptoError("Invalid recovery-code context.");
  }
  const salt = `mm:mfa-recovery:v2:${adminUserId.trim().toLowerCase()}`;
  const derived = await scryptAsync(
    normalized,
    salt,
    RECOVERY_KEY_BYTES,
    RECOVERY_SCRYPT,
  );
  return derived.toString("hex");
}
