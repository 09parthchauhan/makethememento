const DEFAULT_ADMIN_RETURN_PATH = "/admin";

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates that a sign-in return destination is strictly a relative path
 * under /admin. Rejects external, protocol-relative, backslash, traversal,
 * non-admin, and malformed values to prevent open redirects.
 */
export function safeAdminReturnPath(raw: string | null | undefined): string {
  if (typeof raw !== "string") return DEFAULT_ADMIN_RETURN_PATH;
  if (raw.length === 0 || raw.trim() !== raw) return DEFAULT_ADMIN_RETURN_PATH;
  if (hasControlChars(raw) || raw.includes("\\")) {
    return DEFAULT_ADMIN_RETURN_PATH;
  }
  if (!raw.startsWith("/") || raw.startsWith("//")) {
    return DEFAULT_ADMIN_RETURN_PATH;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw, "https://internal.invalid");
  } catch {
    return DEFAULT_ADMIN_RETURN_PATH;
  }

  if (parsed.origin !== "https://internal.invalid") {
    return DEFAULT_ADMIN_RETURN_PATH;
  }
  if (parsed.pathname !== "/admin" && !parsed.pathname.startsWith("/admin/")) {
    return DEFAULT_ADMIN_RETURN_PATH;
  }
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function buildAdminSignInHref(raw: string | null | undefined): string {
  const safePath = safeAdminReturnPath(raw);
  return `/api/auth/signin?callbackUrl=${encodeURIComponent(safePath)}`;
}
