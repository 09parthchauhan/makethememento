/**
 * CSRF guard for admin writes: the Origin header must equal the origin of
 * APP_URL exactly, as a string. Browsers send a bare serialized origin, so
 * any difference in case, a trailing slash, an explicit default port, userinfo
 * or a path is refused. A missing or "null" Origin, or a malformed or opaque
 * APP_URL, is refused too.
 */
export function isSameOrigin(request: Request, appUrl: string): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  let expected: string;
  try {
    expected = new URL(appUrl).origin;
  } catch {
    return false;
  }
  return expected !== "null" && origin === expected;
}
