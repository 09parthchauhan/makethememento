import { createHmac } from "node:crypto";
import { isIP } from "node:net";

import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

import { assertBackendServicesAvailable } from "@/lib/mock-mode";

export type LimitResult = { success: boolean; reason?: string };
export type Limiter = { limit(key: string): Promise<LimitResult> };
export type EmailSignInLimitResult = "allowed" | "limited" | "unavailable";

/** Sliding windows for email sign-in requests. */
export const EMAIL_SIGN_IN_LIMITS = {
  perEmail: { requests: 5, window: "1 h" },
  perIp: { requests: 20, window: "1 h" },
} as const;

// Upstash lets a request through when Redis does not answer in time; the
// sign-in limiter treats that "timeout" result as a refusal instead.
const LIMITER_TIMEOUT_MS = 2000;

/** The two Upstash sliding-window limiters for email sign-in. */
export function createUpstashLimiters({
  url,
  token,
}: {
  url: string;
  token: string;
}): { perEmail: Limiter; perIp: Limiter } {
  let redis: Redis | undefined;
  const build = (
    prefix: string,
    {
      requests,
      window,
    }: (typeof EMAIL_SIGN_IN_LIMITS)[keyof typeof EMAIL_SIGN_IN_LIMITS],
  ): Limiter => {
    let limiter: Ratelimit | undefined;
    return {
      limit(key) {
        assertBackendServicesAvailable(process.env);
        redis ??= new Redis({ url, token });
        limiter ??= new Ratelimit({
          redis,
          limiter: Ratelimit.slidingWindow(requests, window),
          prefix,
          timeout: LIMITER_TIMEOUT_MS,
          analytics: false,
        });
        return limiter.limit(key);
      },
    };
  };
  return {
    perEmail: build("mm:rl:signin-email", EMAIL_SIGN_IN_LIMITS.perEmail),
    perIp: build("mm:rl:signin-ip", EMAIL_SIGN_IN_LIMITS.perIp),
  };
}

/**
 * Checks one email sign-in request against the per-email and per-IP limits.
 * Redis keys are HMACs, so neither the email nor the IP is stored in Upstash.
 * Any limiter failure or timeout refuses the request.
 */
export function createEmailSignInLimiter({
  perEmail,
  perIp,
  secret,
}: {
  perEmail: Limiter;
  perIp: Limiter;
  secret: string;
}) {
  const key = (kind: "email" | "ip", value: string) =>
    createHmac("sha256", secret).update(`${kind}:${value}`).digest("hex");

  return async function checkEmailSignIn({
    email,
    ip,
  }: {
    email: string;
    ip: string | null;
  }): Promise<EmailSignInLimitResult> {
    assertBackendServicesAvailable(process.env);
    try {
      const [byEmail, byIp] = await Promise.all([
        perEmail.limit(key("email", email.trim().toLowerCase())),
        perIp.limit(key("ip", ip ?? "unknown")),
      ]);
      if (byEmail.reason === "timeout" || byIp.reason === "timeout") {
        return "unavailable";
      }
      return byEmail.success && byIp.success ? "allowed" : "limited";
    } catch {
      return "unavailable";
    }
  };
}

/**
 * The client address added by the hosting proxy, never a hop the client
 * supplied, or null when no valid address is present.
 */
export function clientIp(headers: Headers): string | null {
  // Vercel overwrites x-vercel-forwarded-for with the single client address.
  // Otherwise the proxy appends the peer it saw to x-forwarded-for, so only
  // the last hop is trustworthy: earlier hops are whatever the client sent.
  // Whichever header is chosen is validated alone; an invalid value never
  // falls through to a header the client could have set.
  const vercel = headers.get("x-vercel-forwarded-for")?.trim();
  const forwarded = headers.get("x-forwarded-for");
  const candidate = vercel
    ? vercel
    : forwarded !== null
      ? forwarded.split(",").pop()?.trim()
      : headers.get("x-real-ip")?.trim();
  return candidate && isIP(candidate) ? candidate : null;
}

/** Sliding window for admin product and template image uploads. */
export const ADMIN_UPLOAD_LIMIT = { requests: 30, window: "10 m" } as const;

export type AdminUploadLimitResult = "allowed" | "limited" | "unavailable";

type Window = Parameters<typeof Ratelimit.slidingWindow>[1];

/** One Upstash sliding-window limiter, built lazily on first use. */
export function createUpstashLimiter({
  url,
  token,
  prefix,
  requests,
  window,
}: {
  url: string;
  token: string;
  prefix: string;
  requests: number;
  window: Window;
}): Limiter {
  let limiter: Ratelimit | undefined;
  return {
    limit(key) {
      assertBackendServicesAvailable(process.env);
      limiter ??= new Ratelimit({
        redis: new Redis({ url, token }),
        limiter: Ratelimit.slidingWindow(requests, window),
        prefix,
        timeout: LIMITER_TIMEOUT_MS,
        analytics: false,
      });
      return limiter.limit(key);
    },
  };
}

/**
 * Checks one admin upload against the per-admin limit. The Redis key is an
 * HMAC of the admin user id. Any limiter failure or timeout refuses.
 */
export function createAdminUploadLimiter({
  limiter,
  secret,
}: {
  limiter: Limiter;
  secret: string;
}) {
  return async function checkAdminUpload(
    adminUserId: string,
  ): Promise<AdminUploadLimitResult> {
    assertBackendServicesAvailable(process.env);
    try {
      const result = await limiter.limit(
        createHmac("sha256", secret)
          .update(`admin-upload:${adminUserId}`)
          .digest("hex"),
      );
      if (result.reason === "timeout") return "unavailable";
      return result.success ? "allowed" : "limited";
    } catch {
      return "unavailable";
    }
  };
}
