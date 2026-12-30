import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_DEFAULT_WINDOW = 1;
export const PENDING_ENROLLMENT_TTL_MS = 15 * 60 * 1000;
export const RECOVERY_CODE_COUNT = 10;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const LEGACY_ENVELOPE_VERSION = "v1";
const CURRENT_ENVELOPE_VERSION = "v2";
const IV_BYTES = 12;
const KEY_BYTES = 32;
const SECRET_BYTES = 20;
const AUTH_TAG_BYTES = 16;
const OTP_PATTERN = /^\d{6}$/;
const CANONICAL_KEY_BASE64 = /^[A-Za-z0-9+/]{43}=$/;
const STRICT_BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars (no 0/O/1/I)
const RECOVERY_CODE_LENGTH = 16; // 4 groups of 4 chars (80 bits entropy)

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

function buildSecretAad(adminUserId: string): Buffer {
  if (typeof adminUserId !== "string" || adminUserId.trim().length === 0) {
    throw new MfaCryptoError("Invalid MFA encryption context.");
  }
  return Buffer.from(
    `mm:mfa-totp:${CURRENT_ENVELOPE_VERSION}:${adminUserId.trim().toLowerCase()}`,
    "utf8",
  );
}

/** Returns true when an envelope uses the legacy v1 format (without AAD). */
export function isLegacyMfaEnvelope(envelope: string): boolean {
  return (
    typeof envelope === "string" &&
    envelope.startsWith(`${LEGACY_ENVELOPE_VERSION}:`)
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
 * Encrypts a TOTP secret using AES-256-GCM (v2 envelope) with a random 96-bit
 * IV and AAD bound to the envelope version and lowercased adminUserId.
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
  const aad = buildSecretAad(adminUserId);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([
    cipher.update(plaintextSecret, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return [
    CURRENT_ENVELOPE_VERSION,
    iv.toString("base64"),
    authTag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

/**
 * Decrypts a versioned AES-256-GCM encrypted TOTP secret.
 * - v2 enforces AAD binding to adminUserId (prevents cross-account transplantation).
 * - v1 (legacy, no AAD) is rejected by default unless the server-only option
 *   `allowLegacyV1: true` is explicitly supplied during a migration window.
 *   v2 ciphertexts can never be downgraded to v1.
 */
export function decryptMfaSecret(
  envelope: string,
  keyBase64: string,
  adminUserId: string,
  options: { allowLegacyV1?: boolean } = {},
): string {
  if (typeof envelope !== "string") {
    throw new MfaCryptoError("Invalid encrypted MFA secret.");
  }
  const key = parseMfaEncryptionKey(keyBase64);
  const parts = envelope.split(":");
  if (parts.length !== 4) {
    throw new MfaCryptoError("Invalid encrypted MFA secret.");
  }
  const [version, ivB64, tagB64, ctB64] = parts;
  if (
    (version !== CURRENT_ENVELOPE_VERSION &&
      version !== LEGACY_ENVELOPE_VERSION) ||
    !ivB64 ||
    !tagB64 ||
    !ctB64
  ) {
    throw new MfaCryptoError("Invalid encrypted MFA secret.");
  }
  if (version === LEGACY_ENVELOPE_VERSION && options.allowLegacyV1 !== true) {
    throw new MfaCryptoError("Legacy MFA envelope is disabled.");
  }
  try {
    const iv = decodeCanonicalBase64(ivB64);
    const tag = decodeCanonicalBase64(tagB64);
    const ct = decodeCanonicalBase64(ctB64);
    if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
      throw new MfaCryptoError("Invalid encrypted MFA secret.");
    }
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    if (version === CURRENT_ENVELOPE_VERSION) {
      decipher.setAAD(buildSecretAad(adminUserId));
    }
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString(
      "utf8",
    );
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

/** Hashes a recovery code with HMAC-SHA256 keyed by the dedicated MFA key. */
export function hashRecoveryCode(code: string, keyBase64: string): string {
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) {
    throw new MfaCryptoError("Malformed recovery code.");
  }
  const key = parseMfaEncryptionKey(keyBase64);
  return createHmac("sha256", key)
    .update(`mm:mfa-recovery:${normalized}`)
    .digest("hex");
}
