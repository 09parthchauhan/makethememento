import "server-only";

import { createHmac } from "node:crypto";

import { assertBackendServicesAvailable } from "@/lib/mock-mode";

import { createUpstashLimiter } from "./rate-limit";

export const MFA_RATE_LIMITS = {
  enroll: {
    perAdmin: { requests: 5, window: "15 m" },
    perIp: { requests: 15, window: "15 m" },
  },
  verify: {
    perAdmin: { requests: 5, window: "15 m" },
    perIp: { requests: 20, window: "15 m" },
  },
  reset: {
    perAdmin: { requests: 3, window: "1 h" },
    perIp: { requests: 10, window: "1 h" },
  },
} as const;

export type MfaRateLimitScope = keyof typeof MFA_RATE_LIMITS;
export type MfaRateLimitResult = "allowed" | "limited" | "unavailable";

type Limiter = {
  limit(key: string): Promise<{ success: boolean; reason?: string }>;
};

export function createMfaRateLimiter({
  limiters,
  secret,
}: {
  limiters: Record<MfaRateLimitScope, { perAdmin: Limiter; perIp: Limiter }>;
  secret: string;
}) {
  const hashKey = (kind: string, value: string) =>
    createHmac("sha256", secret).update(`mfa:${kind}:${value}`).digest("hex");

  return async function checkMfaLimit({
    scope,
    adminUserId,
    ip,
  }: {
    scope: MfaRateLimitScope;
    adminUserId: string;
    ip: string | null;
  }): Promise<MfaRateLimitResult> {
    assertBackendServicesAvailable(process.env);
    try {
      const pair = limiters[scope];
      const [byAdmin, byIp] = await Promise.all([
        pair.perAdmin.limit(hashKey(`${scope}:admin`, adminUserId)),
        pair.perIp.limit(hashKey(`${scope}:ip`, ip ?? "unknown")),
      ]);
      if (byAdmin.reason === "timeout" || byIp.reason === "timeout") {
        return "unavailable";
      }
      return byAdmin.success && byIp.success ? "allowed" : "limited";
    } catch {
      return "unavailable";
    }
  };
}

export function createUpstashMfaLimiters({
  url,
  token,
}: {
  url: string;
  token: string;
}): Record<MfaRateLimitScope, { perAdmin: Limiter; perIp: Limiter }> {
  return {
    enroll: {
      perAdmin: createUpstashLimiter({
        url,
        token,
        prefix: "mm:rl:mfa-enroll-admin",
        ...MFA_RATE_LIMITS.enroll.perAdmin,
      }),
      perIp: createUpstashLimiter({
        url,
        token,
        prefix: "mm:rl:mfa-enroll-ip",
        ...MFA_RATE_LIMITS.enroll.perIp,
      }),
    },
    verify: {
      perAdmin: createUpstashLimiter({
        url,
        token,
        prefix: "mm:rl:mfa-verify-admin",
        ...MFA_RATE_LIMITS.verify.perAdmin,
      }),
      perIp: createUpstashLimiter({
        url,
        token,
        prefix: "mm:rl:mfa-verify-ip",
        ...MFA_RATE_LIMITS.verify.perIp,
      }),
    },
    reset: {
      perAdmin: createUpstashLimiter({
        url,
        token,
        prefix: "mm:rl:mfa-reset-admin",
        ...MFA_RATE_LIMITS.reset.perAdmin,
      }),
      perIp: createUpstashLimiter({
        url,
        token,
        prefix: "mm:rl:mfa-reset-ip",
        ...MFA_RATE_LIMITS.reset.perIp,
      }),
    },
  };
}
