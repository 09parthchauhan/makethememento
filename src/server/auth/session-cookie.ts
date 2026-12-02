export type RequestCookie = { name: string; value: string };

/**
 * The session token Auth.js itself would read from these request cookies.
 *
 * Auth.js does not read one cookie by name: its SessionStore collects every
 * cookie whose name merely starts with the session cookie name (the `.0`,
 * `.1` chunks, but also any other suffix), keeps the last value per name,
 * sorts the names by the number after the last dot, and joins the values.
 * Reading only the exact name would let a request carry a token that the
 * framework uses and this code never sees.
 *
 * `getToken` from `next-auth/jwt` would do this, but its types demand a full
 * Next.js request, so the same steps are repeated here. The parity tests in
 * `session-cookie.test.ts` compare this against the pinned Auth.js
 * `SessionStore` so an upgrade that changes the behavior fails loudly. The
 * Authorization header never matters: `SessionStore` reads cookies only.
 *
 * Returns undefined when there is no token. The result is a candidate only;
 * callers still validate its shape and look it up.
 */
export function readSessionToken(
  cookies: readonly RequestCookie[],
  cookieName: string,
): string | undefined {
  const chunks = new Map<string, string>();
  for (const { name, value } of cookies) {
    if (name.startsWith(cookieName)) chunks.set(name, value);
  }
  // Same suffix rule as Auth.js, including parseInt's default radix.
  const suffix = (name: string) =>
    Number.parseInt(name.split(".").pop() ?? "0");
  const token = [...chunks.keys()]
    .sort((a, b) => suffix(a) - suffix(b))
    .map((name) => chunks.get(name) ?? "")
    .join("");
  return token === "" ? undefined : token;
}
