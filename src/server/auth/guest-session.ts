import "server-only";

import { cookies } from "next/headers";

import { env } from "@/lib/env";
import { assertBackendServicesAvailable } from "@/lib/mock-mode";

import { generateToken, hashToken, isGeneratedToken } from "./tokens";

/** Guest cookies last this long from the first request that needs one. */
export const GUEST_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** A verified guest identity: only the hash of the cookie, never the cookie. */
export type GuestSession = { guestSessionHash: string };

function isSecure(): boolean {
  return new URL(env.APP_URL).protocol === "https:";
}

// The __Host- prefix makes browsers refuse the cookie unless it is Secure,
// has Path=/ and no Domain, so a subdomain can never plant a guest id.
// Browsers reject that prefix over plain http, hence the local fallback.
function cookieName(): string {
  return isSecure() ? "__Host-mm_guest" : "mm_guest";
}

function sessionFor(token: string): GuestSession {
  return { guestSessionHash: hashToken(token) };
}

/**
 * The guest session from the request cookie, or null when the cookie is
 * missing or not a token this server could have issued. Read-only, so it is
 * safe in Server Components.
 */
export async function getGuestSession(): Promise<GuestSession | null> {
  assertBackendServicesAvailable(process.env);
  const value = (await cookies()).get(cookieName())?.value;
  return value !== undefined && isGeneratedToken(value)
    ? sessionFor(value)
    : null;
}

/**
 * The current guest session, issuing a new guest cookie when there is no
 * valid one. Next.js only allows setting cookies in Route Handlers and
 * Server Actions, so call it only from those.
 */
export async function ensureGuestSession(): Promise<GuestSession> {
  assertBackendServicesAvailable(process.env);
  const existing = await getGuestSession();
  if (existing) return existing;
  const token = generateToken();
  (await cookies()).set(cookieName(), token, {
    httpOnly: true,
    secure: isSecure(),
    sameSite: "lax",
    path: "/",
    maxAge: GUEST_SESSION_MAX_AGE_SECONDS,
  });
  return sessionFor(token);
}
