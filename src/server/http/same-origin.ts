/**
 * CSRF guard for admin writes: the Origin header must name the same origin as
 * APP_URL. A missing, "null" or malformed Origin, or a malformed APP_URL, is
 * refused.
 */
export function isSameOrigin(request: Request, appUrl: string): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  try {
    return new URL(origin).origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}
