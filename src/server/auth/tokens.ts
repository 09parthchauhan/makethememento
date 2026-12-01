import { createHash, randomBytes } from "node:crypto";

const GENERATED_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** 256 random bits as unpadded base64url, for cookies and session tokens. */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/** True when `value` has the exact shape `generateToken()` produces. */
export function isGeneratedToken(value: string): boolean {
  return GENERATED_TOKEN.test(value);
}

/**
 * Lowercase SHA-256 hex, the only form in which tokens and cookies are
 * stored or passed to row-level security.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
