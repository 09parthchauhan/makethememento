import "server-only";

import { env } from "@/lib/env";
import {
  ADMIN_UPLOAD_LIMIT,
  createAdminUploadLimiter,
  createUpstashLimiter,
  type AdminUploadLimitResult,
} from "@/server/auth/rate-limit";

// Built on first use, so importing the route opens no connection.
let check:
  ((adminUserId: string) => Promise<AdminUploadLimitResult>) | undefined;

/** Per-admin upload rate limit. Fails closed ("unavailable") on any error. */
export function checkAdminUploadLimit(
  adminUserId: string,
): Promise<AdminUploadLimitResult> {
  check ??= createAdminUploadLimiter({
    limiter: createUpstashLimiter({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN,
      prefix: "mm:rl:admin-upload",
      ...ADMIN_UPLOAD_LIMIT,
    }),
    secret: env.AUTH_SECRET,
  });
  return check(adminUserId);
}
